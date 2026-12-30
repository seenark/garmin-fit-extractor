#![warn(clippy::map_err_ignore)]
use super::{
    privacy::{self, Document, Policy, Projection},
    stream::{
        CHUNK_BYTES, OBSERVATION_RULE, RevisionReader, SourceProof, project_document,
        visit_document,
    },
    zones as hr_zones,
};
use crate::error::ApiError;
use crate::garmin::database_cause;
use axum::{
    body::{Body, Bytes},
    http::{HeaderValue, StatusCode, header},
    response::Response,
};
use chrono::{SecondsFormat, Utc};
use futures_util::{Stream, stream};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction, pool::PoolConnection};
use std::{
    cell::RefCell,
    collections::{BTreeMap, HashMap, HashSet},
    io::{self, Read, Write},
    pin::Pin as StreamPin,
    rc::Rc,
    sync::{Arc, LazyLock, Mutex, Weak},
    task::{Context, Poll},
    time::{Duration, Instant},
};
use tokio::sync::{Semaphore, oneshot, watch};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportMode {
    Coach,
    Full,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportRequest {
    pub activity_ids: Vec<Uuid>,
    pub mode: ExportMode,
    #[serde(default)]
    pub include_location: bool,
    #[serde(default)]
    pub include_device_identifiers: bool,
}

fn invalid_selection() -> ApiError {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "INVALID_EXPORT_SELECTION",
        "Select distinct, owned activities with coherent ready revisions.",
    )
}
fn not_ready() -> ApiError {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "EXPORT_NOT_READY",
        "Wait for coherent analysis and the historical threshold snapshot before exporting.",
    )
}
fn unavailable() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "EXPORT_UNAVAILABLE",
        "The export is unavailable, expired, or revoked.",
    )
}
fn internal() -> ApiError {
    ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "EXPORT_FAILED",
        "The export could not be completed.",
    )
}
mod cause {
    use std::{borrow::Cow, fmt, io};

    /// Why an export failed, safe to log: a literal or an error's category, never its own text.
    #[derive(Clone, Debug)]
    pub(super) struct Cause(Cow<'static, str>);
    impl Cause {
        pub(super) fn context(self, context: &'static str) -> Self {
            Self(format!("{context}: {}", self.0).into())
        }
    }
    impl fmt::Display for Cause {
        fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str(&self.0)
        }
    }
    impl std::error::Error for Cause {}
    impl From<&'static str> for Cause {
        fn from(reason: &'static str) -> Self {
            Self(reason.into())
        }
    }
    impl From<&sqlx::Error> for Cause {
        fn from(error: &sqlx::Error) -> Self {
            Self(crate::garmin::database_cause(error).into())
        }
    }
    impl From<sqlx::Error> for Cause {
        fn from(error: sqlx::Error) -> Self {
            Self::from(&error)
        }
    }
    impl From<serde_json::Error> for Cause {
        fn from(error: serde_json::Error) -> Self {
            if error.is_io() {
                return io::Error::from(error).into();
            }
            Self(
                format!(
                    "json: {:?} at line {} column {}",
                    error.classify(),
                    error.line(),
                    error.column()
                )
                .into(),
            )
        }
    }
    impl From<io::Error> for Cause {
        fn from(error: io::Error) -> Self {
            if let Some(inner) = error.get_ref() {
                if let Some(cause) = inner.downcast_ref::<Self>() {
                    return cause.clone();
                }
                // The stream readers report fixed `RUNS_*` codes; only that shape passes.
                let code = inner.to_string();
                if code.starts_with("RUNS_")
                    && code.bytes().all(|b| b.is_ascii_uppercase() || b == b'_')
                {
                    return Self(code.into());
                }
            }
            Self(format!("io: {}", error.kind()).into())
        }
    }
    impl From<axum::Error> for Cause {
        fn from(error: axum::Error) -> Self {
            match error.into_inner().downcast::<io::Error>() {
                Ok(error) => (*error).into(),
                Err(_) => "response body failed".into(),
            }
        }
    }
    impl From<tokio::task::JoinError> for Cause {
        fn from(error: tokio::task::JoinError) -> Self {
            // A panic message can quote data.
            if error.is_panic() {
                "task panicked".into()
            } else {
                "task cancelled".into()
            }
        }
    }
    impl From<tokio::time::error::Elapsed> for Cause {
        fn from(_: tokio::time::error::Elapsed) -> Self {
            "deadline elapsed".into()
        }
    }
    impl From<uuid::Error> for Cause {
        fn from(_: uuid::Error) -> Self {
            "invalid uuid".into()
        }
    }
    impl From<std::num::TryFromIntError> for Cause {
        fn from(_: std::num::TryFromIntError) -> Self {
            "integer out of range".into()
        }
    }
    impl From<axum::http::header::InvalidHeaderValue> for Cause {
        fn from(_: axum::http::header::InvalidHeaderValue) -> Self {
            "invalid header value".into()
        }
    }
    impl From<tokio::sync::AcquireError> for Cause {
        fn from(_: tokio::sync::AcquireError) -> Self {
            "build permits closed".into()
        }
    }
    impl From<std::cell::BorrowMutError> for Cause {
        fn from(_: std::cell::BorrowMutError) -> Self {
            "export transaction busy".into()
        }
    }
    impl<T> From<std::sync::PoisonError<T>> for Cause {
        fn from(_: std::sync::PoisonError<T>) -> Self {
            "lock poisoned".into()
        }
    }
}
use cause::Cause;

/// An `io::Error` whose reason survives the next conversion into a `Cause`.
fn io_error(cause: impl Into<Cause>) -> io::Error {
    io::Error::other(cause.into())
}
#[track_caller]
fn failed(reason: impl Into<Cause>) -> ApiError {
    let reason = reason.into();
    tracing::error!(site = %std::panic::Location::caller(), %reason, "export failed");
    internal()
}

#[track_caller]
fn recovery_failed(cause: impl Into<Cause>) -> ApiError {
    let cause = cause.into();
    tracing::error!(
        site = %std::panic::Location::caller(),
        %cause,
        "export reader recovery failed"
    );
    super::store::delete_incomplete()
}
/// For the download body, whose errors reach no handler that could log them.
#[track_caller]
fn stream_failed(reason: &'static str, cause: impl Into<Cause>) -> io::Error {
    let cause = cause.into();
    tracing::error!(site = %std::panic::Location::caller(), %cause, "{reason}");
    io_error(reason)
}
trait OrInternal<T> {
    fn or_internal(self) -> Result<T, ApiError>;
}
impl<T, E: Into<Cause>> OrInternal<T> for Result<T, E> {
    #[track_caller]
    fn or_internal(self) -> Result<T, ApiError> {
        match self {
            Ok(value) => Ok(value),
            Err(error) => Err(failed(error)),
        }
    }
}
impl<T> OrInternal<T> for Option<T> {
    #[track_caller]
    fn or_internal(self) -> Result<T, ApiError> {
        match self {
            Some(value) => Ok(value),
            None => Err(failed("missing value")),
        }
    }
}
fn busy() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "EXPORT_BUSY",
        "The account is busy with another operation. Try again in a few seconds.",
    )
}
fn validate_selection(request: &ExportRequest) -> Result<(), ApiError> {
    if request.activity_ids.is_empty()
        || request.activity_ids.iter().collect::<HashSet<_>>().len() != request.activity_ids.len()
    {
        return Err(invalid_selection());
    }
    Ok(())
}

// Share the same SQL fence between creation, admission, monitoring, and each
// chunk fetch. The correlated chunk form adds no selection copy or round trip.
macro_rules! affected_tombstones {
    ($ids:literal) => {concat!(
        "EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.owner_id=$1 AND (t.activity_id=ANY(", $ids, "::text[]) OR EXISTS(SELECT 1 FROM runs_activities deleted JOIN runs_activities affected ON affected.owner_id=deleted.owner_id AND affected.end_order BETWEEN deleted.end_order AND deleted.end_order+interval '7 days' WHERE deleted.owner_id=$1 AND deleted.id=t.activity_id AND affected.id=ANY(", $ids, "::text[])) OR EXISTS(SELECT 1 FROM runs_estimates estimate JOIN runs_estimate_dependencies dependency ON dependency.estimate_id=estimate.id AND dependency.owner_id=estimate.owner_id WHERE estimate.owner_id=$1 AND estimate.activity_id=ANY(", $ids, "::text[]) AND dependency.activity_id=t.activity_id)))"
    )};
}
// The readiness rule for exporting a run: current manifest, all three revisions and a fresh estimate.
macro_rules! readable_runs {
    ($columns:literal, $id:literal, $lock:literal) => {concat!(
        "SELECT ", $columns, " FROM runs_activities a JOIN runs_manifests m ON m.id=a.current_manifest_id AND m.owner_id=a.owner_id AND m.activity_id=a.id JOIN runs_revisions d ON d.id=m.decoded_revision_id AND d.owner_id=a.owner_id AND d.activity_id=a.id AND d.stage='decoded' JOIN runs_revisions n ON n.id=m.normalized_revision_id AND n.owner_id=a.owner_id AND n.activity_id=a.id AND n.stage='normalized' JOIN runs_revisions r ON r.id=m.analysis_revision_id AND r.owner_id=a.owner_id AND r.activity_id=a.id AND r.stage='analysis' JOIN runs_estimates e ON e.activity_id=a.id AND e.owner_id=a.owner_id AND e.manifest_id=m.id AND e.generation=a.history_generation AND e.evidence_cutoff=a.end_time WHERE a.owner_id=$1 AND ", $id, " AND m.versions->>'observationRule'=$3", $lock
    )};
}
const AFFECTED_TOMBSTONES: &str = concat!("SELECT ", affected_tombstones!("$2"));

struct ReadConnection {
    connection: PoolConnection<Postgres>,
    previous_timeout: String,
}
impl ReadConnection {
    async fn acquire(pool: &PgPool) -> Result<Self, sqlx::Error> {
        let mut connection = pool.acquire().await?;
        // Cancellation must close the socket, not leave return_to_pool waiting
        // indefinitely for a blocked query's ReadyForQuery.
        connection.close_on_drop();
        let row=sqlx::query("WITH previous AS MATERIALIZED (SELECT current_setting('statement_timeout') AS timeout) SELECT timeout,set_config('statement_timeout','30s',false) FROM previous")
            .fetch_one(&mut *connection).await?;
        Ok(Self {
            connection,
            previous_timeout: row.try_get("timeout")?,
        })
    }
    async fn finish(mut self) -> Result<(), sqlx::Error> {
        sqlx::query("SELECT set_config('statement_timeout',$1,false)")
            .bind(&self.previous_timeout)
            .execute(&mut *self.connection)
            .await?;
        self.connection.return_to_pool().await;
        Ok(())
    }
}
/// Cancels a build when the activity or one it depends on is deleted. Dropping the returned sender,
/// as a dropped request does, cancels it too.
fn monitor_creation(
    pool: PgPool,
    owner: String,
    ids: Arc<Vec<String>>,
) -> (watch::Receiver<bool>, oneshot::Sender<()>) {
    let (signal, cancel) = watch::channel(false);
    let (request, mut abandoned) = oneshot::channel();
    tokio::spawn(async move {
        loop {
            let check = async {
                let mut connection = ReadConnection::acquire(&pool).await?;
                let cancelled = sqlx::query_scalar::<_, bool>(AFFECTED_TOMBSTONES)
                    .bind(&owner)
                    .bind(&*ids)
                    .fetch_one(&mut *connection.connection)
                    .await?;
                connection.finish().await?;
                Ok::<_, sqlx::Error>(cancelled)
            };
            let cancelled = tokio::select! {
                _=signal.closed()=>return,
                _=&mut abandoned=>break,
                result=tokio::time::timeout(Duration::from_secs(5),check)=>match result {
                    Ok(Ok(cancelled)) => cancelled,
                    Ok(Err(error)) => {
                        tracing::error!(
                            cause = %database_cause(&error),
                            "export creation monitor failed"
                        );
                        true
                    }
                    Err(elapsed) => {
                        tracing::error!(cause = %elapsed, "export creation monitor failed");
                        true
                    }
                },
            };
            if cancelled {
                break;
            }
            tokio::select! {
                _=signal.closed()=>return,
                _=&mut abandoned=>break,
                _=tokio::time::sleep(Duration::from_millis(100))=>{},
            }
        }
        let _ = signal.send(true);
    });
    (cancel, request)
}

fn check_creation(cancel: &watch::Receiver<bool>) -> io::Result<()> {
    if *cancel.borrow() || cancel.has_changed().is_err() {
        return Err(io_error("export creation cancelled"));
    }
    Ok(())
}

async fn missing_run(
    transaction: &mut Transaction<'static, Postgres>,
    owner: &str,
    ids: &[String],
) -> ApiError {
    let owned: i64 = match sqlx::query_scalar("SELECT count(*) FROM (SELECT id FROM runs_activities WHERE owner_id=$1 AND id=ANY($2) UNION SELECT id FROM extractions WHERE user_id=$1 AND id=ANY($2)) AS selected")
        .bind(owner).bind(ids).fetch_one(&mut **transaction).await
    {
        Ok(owned) => owned,
        Err(error) => return failed(error),
    };
    if owned != ids.len() as i64 {
        return ApiError::not_found();
    }
    match sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM extractions WHERE user_id=$1 AND id=ANY($2))",
    )
    .bind(owner)
    .bind(ids)
    .fetch_one(&mut **transaction)
    .await
    {
        Ok(true) => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "LEGACY_EXPORT_UNSUPPORTED",
            "Original source and a compatible export revision are unavailable.",
        ),
        Ok(false) => not_ready(),
        Err(error) => failed(error),
    }
}

/// A lock wait that outlives `statement_timeout` means another operation holds the account.
#[track_caller]
fn lock_failed(error: sqlx::Error) -> ApiError {
    match &error {
        sqlx::Error::Database(database) if database.code().as_deref() == Some("57014") => busy(),
        _ => failed(&error),
    }
}

async fn begin_build(pool: &PgPool) -> Result<Transaction<'static, Postgres>, ApiError> {
    let mut transaction = pool.begin().await.or_internal()?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *transaction)
        .await
        .or_internal()?;
    Ok(transaction)
}

/// The pinned revisions of the selected runs and the context read beside them.
struct Selection {
    pins: Vec<Pin>,
    manifests: Vec<String>,
    /// Only a coach document reads these.
    contexts: Vec<CoachContext>,
    shoes: Vec<Vec<(Value, Option<f64>, String)>>,
    run_types: Vec<Value>,
}

/// Pins each run's current manifest and estimate. The `FOR SHARE` row lock holds them until the
/// transaction ends: reprocessing, history recomputation and deletion (also of a run the estimate
/// depends on) all have to update this activity row before they can commit.
async fn select_runs(
    pool: &PgPool,
    transaction: &mut Transaction<'static, Postgres>,
    owner: &str,
    ids: &[String],
    mode: ExportMode,
) -> Result<Selection, ApiError> {
    let rows = sqlx::query(readable_runs!("a.id,m.id AS manifest_id,m.decoded_revision_id,m.normalized_revision_id,m.analysis_revision_id,e.id AS estimate_id", "a.id=ANY($2)", " FOR SHARE OF a"))
        .bind(owner).bind(ids).bind(OBSERVATION_RULE).fetch_all(&mut **transaction).await.map_err(lock_failed)?;
    if rows.len() != ids.len() {
        return Err(missing_run(transaction, owner, ids).await);
    }
    let mut by_id = BTreeMap::new();
    for row in rows {
        by_id.insert(row.try_get::<String, _>("id").or_internal()?, row);
    }
    let mut pins = Vec::with_capacity(ids.len());
    let mut manifests = Vec::with_capacity(ids.len());
    for id in ids {
        let row = by_id.remove(id).ok_or_else(invalid_selection)?;
        manifests.push(row.try_get::<String, _>("manifest_id").or_internal()?);
        pins.push(Pin {
            id: id.clone(),
            decoded: row.try_get("decoded_revision_id").or_internal()?,
            normalized: row.try_get("normalized_revision_id").or_internal()?,
            analysis: row.try_get("analysis_revision_id").or_internal()?,
            estimate: row.try_get("estimate_id").or_internal()?,
        });
    }
    let mut contexts = Vec::new();
    if mode == ExportMode::Coach {
        for id in ids {
            contexts.push(coach_context(pool, transaction, owner, id).await?);
        }
    }
    let mut shoes = Vec::new();
    for id in ids {
        shoes.push(shoe_rows(transaction, owner, id).await?);
    }
    let mut run_types = Vec::new();
    for id in ids {
        run_types.push(run_type_value(transaction, owner, id).await?);
    }
    Ok(Selection {
        pins,
        manifests,
        contexts,
        shoes,
        run_types,
    })
}

struct Built {
    transaction: Transaction<'static, Postgres>,
    /// The whole document for `Destination::Memory`; empty once a stored export is flushed.
    bytes: Vec<u8>,
    /// Bytes stored as chunks.
    length: u64,
    omissions: Value,
}

/// Writes the selection's document to `destination` on a blocking thread. A deletion that stops
/// the build reports the export unavailable.
#[allow(clippy::too_many_arguments)]
async fn build_document(
    pool: &PgPool,
    transaction: Transaction<'static, Postgres>,
    destination: Destination,
    owner: &str,
    ids: &[String],
    selection: Selection,
    request: ExportRequest,
    generated: String,
    cancel: watch::Receiver<bool>,
) -> Result<Built, ApiError> {
    let build_owner = owner.to_owned();
    let build_cancel = cancel.clone();
    let built = tokio::task::spawn_blocking(move || {
        let mut writer =
            PrettyWriter::new(SnapshotWriter::new(transaction, destination, build_cancel));
        let omissions =
            write_snapshot(&mut writer, &build_owner, &selection, &request, &generated)?;
        writer.inner.write_all(b"\n").or_internal()?;
        writer.inner.flush().or_internal()?;
        Ok::<_, ApiError>(Built {
            transaction: Rc::try_unwrap(writer.inner.transaction)
                // Hidden: the error is the transaction handle itself; `failed` logs the reason.
                .map_err(|_shared| failed("snapshot transaction still shared"))?
                .into_inner(),
            bytes: writer.inner.buffer,
            length: writer.inner.length,
            omissions,
        })
    })
    .await
    .or_internal()?;
    if built.is_err()
        && check_creation(&cancel).is_err()
        && matches!(
            sqlx::query_scalar::<_, bool>(AFFECTED_TOMBSTONES)
                .bind(owner)
                .bind(ids)
                .fetch_one(pool)
                .await,
            Ok(true)
        )
    {
        return Err(unavailable());
    }
    built
}

/// The last fence before a built document leaves: no deletion may have landed during the build.
async fn ensure_not_deleted(
    transaction: &mut Transaction<'static, Postgres>,
    owner: &str,
    ids: &[String],
    cancel: &watch::Receiver<bool>,
) -> Result<(), ApiError> {
    let deleted: bool = sqlx::query_scalar(AFFECTED_TOMBSTONES)
        .bind(owner)
        .bind(ids)
        .fetch_one(&mut **transaction)
        .await
        .or_internal()?;
    if deleted || check_creation(cancel).is_err() {
        return Err(unavailable());
    }
    Ok(())
}

pub async fn create(pool: &PgPool, owner: Uuid, request: ExportRequest) -> Result<Value, ApiError> {
    validate_selection(&request)?;
    let ids: Arc<Vec<_>> = Arc::new(request.activity_ids.iter().map(Uuid::to_string).collect());
    let owner = owner.to_string();
    let mut transaction = begin_build(pool).await?;
    sqlx::query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))")
        .bind(&owner)
        .execute(&mut *transaction)
        .await
        .map_err(lock_failed)?;
    let selection = select_runs(pool, &mut transaction, &owner, &ids, request.mode).await?;
    let generated_at = Utc::now();
    let generated = generated_at.to_rfc3339_opts(SecondsFormat::Millis, true);
    let expires =
        (generated_at + chrono::Duration::minutes(15)).to_rfc3339_opts(SecondsFormat::Millis, true);
    let token = Uuid::new_v4().to_string();
    let mode = mode_name(request.mode);
    sqlx::query("INSERT INTO runs_exports(token,owner_id,activity_ids,manifest_ids,byte_length,mode,meta,generated_at,expires_at) VALUES($1,$2,$3,$4,0,$5,'{}'::jsonb,$6,$7::timestamptz)")
        .bind(&token).bind(&owner).bind(&*ids).bind(&selection.manifests).bind(mode).bind(&generated).bind(&expires).execute(&mut *transaction).await.or_internal()?;
    let (cancel, _request) = monitor_creation(pool.clone(), owner.clone(), ids.clone());
    let Built {
        mut transaction,
        length: byte_length,
        omissions,
        ..
    } = build_document(
        pool,
        transaction,
        Destination::Stored {
            token: token.clone(),
            position: 0,
        },
        &owner,
        &ids,
        selection,
        request,
        generated.clone(),
        cancel.clone(),
    )
    .await?;
    let meta = json!({"privacyOmissions":omissions,"policyVersion":privacy::POLICY_VERSION});
    sqlx::query("UPDATE runs_exports SET byte_length=$2,meta=$3::jsonb WHERE token=$1")
        .bind(&token)
        .bind(i64::try_from(byte_length).or_internal()?)
        .bind(meta.to_string())
        .execute(&mut *transaction)
        .await
        .or_internal()?;
    ensure_not_deleted(&mut transaction, &owner, &ids, &cancel).await?;
    transaction.commit().await.or_internal()?;
    Ok(
        json!({"token":token,"generatedAt":generated,"expiresAt":expires,"byteLength":byte_length,"privacyOmissions":meta["privacyOmissions"],"downloadUrl":format!("/api/v2/runs/exports/{token}")}),
    )
}

/// Parallel `get_activity` builds. Each holds one of the pool's five connections and borrows more
/// for its context and monitor, so an unbounded burst would leave every build waiting for another.
static COACH_BUILDS: Semaphore = Semaphore::const_new(2);

/// The AI-coach JSON of one activity without its samples, for the MCP `get_activity` tool
/// (privacy defaults: no location, no device identifiers). Built in memory: it writes nothing
/// and does not wait for the owner lock.
pub async fn coach_document(pool: &PgPool, owner: Uuid, activity: Uuid) -> Result<Value, ApiError> {
    let request = ExportRequest {
        activity_ids: vec![activity],
        mode: ExportMode::Coach,
        include_location: false,
        include_device_identifiers: false,
    };
    let ids = Arc::new(vec![activity.to_string()]);
    let owner = owner.to_string();
    let _permit = COACH_BUILDS.acquire().await.or_internal()?;
    let mut transaction = begin_build(pool).await?;
    let selection = select_runs(pool, &mut transaction, &owner, &ids, request.mode).await?;
    let generated = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
    let (cancel, _request) = monitor_creation(pool.clone(), owner.clone(), ids.clone());
    let Built {
        mut transaction,
        bytes,
        ..
    } = build_document(
        pool,
        transaction,
        Destination::Memory,
        &owner,
        &ids,
        selection,
        request,
        generated,
        cancel.clone(),
    )
    .await?;
    ensure_not_deleted(&mut transaction, &owner, &ids, &cancel).await?;
    transaction.rollback().await.or_internal()?;
    serde_json::from_slice(&bytes).or_internal()
}

trait SliceOrEmpty {
    fn as_slice_or_empty(&self) -> &[Value];
}
impl SliceOrEmpty for Value {
    fn as_slice_or_empty(&self) -> &[Value] {
        self.as_array().map_or(&[][..], Vec::as_slice)
    }
}

/// Hard row cap of `get_activity_samples`; a window that needs more is refused, never truncated.
pub const SAMPLE_ROW_CAP: usize = 1200;

/// Maps an MCP metric name to its stored sample key.
pub fn sample_metric(name: &str) -> Option<&'static str> {
    Some(match name {
        "pace" => "paceSecondsPerKm",
        "hr" => "heartRateBpm",
        "power" => "powerWatts",
        "cadence" => "cadenceStepsPerMinute",
        "altitude" => "altitudeMeters",
        "distance" => "distanceMeters",
        "speed" => "speedMps",
        _ => return None,
    })
}

/// Samples of one activity inside `[from, to)` elapsed seconds (half-open, so a span of `1200 x resolution`
/// never needs more than `SAMPLE_ROW_CAP` rows), for the MCP `get_activity_samples` tool.
/// 1 s returns the stored records untouched; 5/10/30 s reuse the coach export aggregation
/// (time-weighted, split at lap/segment/pause/gap boundaries) with min/max for every metric.
/// `Err` is a user-facing message.
pub async fn activity_samples(
    pool: &PgPool,
    owner: Uuid,
    activity: Uuid,
    window: (f64, f64),
    resolution: u32,
    metrics: &[&'static str],
) -> Result<Result<Value, String>, ApiError> {
    let owner_text = owner.to_string();
    let activity_text = activity.to_string();
    let mut transaction = pool.begin().await.or_internal()?;
    sqlx::query("SET LOCAL statement_timeout='30s'")
        .execute(&mut *transaction)
        .await
        .or_internal()?;
    let row = sqlx::query(readable_runs!(
        "m.normalized_revision_id,n.payload::text AS normalized,r.payload::text AS analysis",
        "a.id=$2",
        " FOR SHARE OF a"
    ))
    .bind(&owner_text)
    .bind(&activity_text)
    .bind(OBSERVATION_RULE)
    .fetch_optional(&mut *transaction)
    .await
    .or_internal()?;
    let Some(row) = row else {
        return Err(missing_run(&mut transaction, &owner_text, &[activity_text]).await);
    };
    let revision: String = row.try_get("normalized_revision_id").or_internal()?;
    let metadata: Value =
        serde_json::from_str(&row.try_get::<String, _>("normalized").or_internal()?)
            .or_internal()?;
    let analysis: Value =
        serde_json::from_str(&row.try_get::<String, _>("analysis").or_internal()?).or_internal()?;
    if metadata["schemaVersion"] != "2.0.0" || !analysis.is_object() {
        return Err(invalid_selection());
    }
    let (normalized, transaction) = tokio::task::spawn_blocking(move || {
        let transaction = Rc::new(RefCell::new(transaction));
        let reader = super::stream::RevisionReader::new_transaction(
            Rc::clone(&transaction),
            owner_text,
            revision,
            "analysisInput",
            &metadata["documents"]["analysisInput"],
        )?;
        let normalized: Value = serde_json::from_reader(reader).or_internal()?;
        let transaction = Rc::try_unwrap(transaction)
            .map_err(|_shared| failed("samples transaction still shared"))?
            .into_inner();
        Ok::<_, ApiError>((normalized, transaction))
    })
    .await
    .or_internal()??;
    let result = sample_window(&normalized, &analysis, window, resolution, metrics);
    transaction.rollback().await.or_internal()?;
    Ok(result)
}

fn sample_window(
    normalized: &Value,
    analysis: &Value,
    (from, to): (f64, f64),
    resolution: u32,
    metrics: &[&'static str],
) -> Result<Value, String> {
    let allowed = SAMPLE_ROW_CAP as f64 * f64::from(resolution);
    if !(from.is_finite() && to.is_finite() && from >= 0.0 && to >= from) {
        return Err(
            "fromElapsed and toElapsed must be seconds with 0 <= fromElapsed <= toElapsed.".into(),
        );
    }
    let too_many = || {
        format!(
            "At {resolution} s resolution one call returns at most {SAMPLE_ROW_CAP} rows, a span of at most {allowed} s. Request a narrower window or a coarser resolution."
        )
    };
    if to - from > allowed {
        return Err(too_many());
    }
    let samples = normalized["samples"].as_slice_or_empty();
    let rows: Vec<Value> = if resolution == 1 {
        samples
            .iter()
            .filter(|sample| {
                sample["elapsedSeconds"]
                    .as_f64()
                    .is_some_and(|t| t >= from && t < to)
            })
            .map(|sample| {
                let mut row = json!({"elapsedSeconds":sample["elapsedSeconds"],"timerRunning":sample["timerRunning"]});
                for metric in metrics {
                    row[*metric] = sample[*metric].as_f64().into();
                }
                row
            })
            .collect()
    } else {
        let mut boundaries = analysis_boundaries(analysis);
        for values in [&normalized["laps"], &normalized["timerEvents"]] {
            for value in values.as_slice_or_empty() {
                add_boundaries(&mut boundaries, value);
            }
        }
        let mut coach = Coach::new(
            boundaries,
            normalized["laps"].as_slice_or_empty(),
            ("unknown", None),
        );
        coach.resolution = f64::from(resolution);
        coach.extremes = METRICS;
        let mut buckets = Vec::new();
        let mut emit = |value| {
            buckets.push(value);
            Ok(())
        };
        for sample in samples {
            coach
                .push(sample.clone(), &mut emit)
                .expect("in-memory JSON emission");
        }
        coach.finish(&mut emit).expect("in-memory JSON emission");
        buckets
            .into_iter()
            .filter(|bucket| {
                let start = bucket["startElapsedSeconds"].as_f64();
                let end = bucket["endElapsedSeconds"].as_f64();
                start.is_some_and(|start| {
                    start < to && (start >= from || end.is_some_and(|end| end > from))
                })
            })
            .map(|bucket| {
                let mut row = json!({"startElapsedSeconds":bucket["startElapsedSeconds"],"endElapsedSeconds":bucket["endElapsedSeconds"],"timerRunning":bucket["timerRunning"],"sourceCount":bucket["sourceCount"],"min":{},"max":{}});
                for metric in metrics {
                    row[*metric] = bucket[*metric].clone();
                    row["min"][*metric] = bucket["extremes"][*metric]["min"].clone();
                    row["max"][*metric] = bucket["extremes"][*metric]["max"].clone();
                }
                row
            })
            .collect()
    };
    if rows.len() > SAMPLE_ROW_CAP {
        return Err(too_many());
    }
    // Pauses and gaps inside the window: no value is invented across them.
    let mut interruptions = Vec::new();
    for (kind, list) in [
        ("gap", &analysis["quality"]["gaps"]),
        ("timerPause", &analysis["quality"]["timerPauseIntervals"]),
    ] {
        for item in list.as_slice_or_empty() {
            let (start, end) = (
                item["startElapsedSeconds"].as_f64(),
                item["endElapsedSeconds"].as_f64(),
            );
            if let (Some(start), Some(end)) = (start, end)
                && start <= to
                && end >= from
            {
                interruptions.push(json!({"kind":kind,"startElapsedSeconds":start,"endElapsedSeconds":end,"reason":item["reason"]}));
            }
        }
    }
    Ok(json!({
        "resolutionSeconds":resolution,"fromElapsed":from,"toElapsed":to,
        "rows":rows,"interruptions":interruptions,
        "notes":"Missing metrics are null, never filled. timerRunning=false rows are recorded while the timer was paused; interruptions lists pauses and recording gaps inside the window.",
    }))
}

fn mode_name(mode: ExportMode) -> &'static str {
    match mode {
        ExportMode::Coach => "coach",
        ExportMode::Full => "full",
    }
}
struct Pin {
    id: String,
    decoded: String,
    normalized: String,
    analysis: String,
    estimate: String,
}

/// Fixture/schema oracle. Runtime snapshots use bounded archive readers and the chunk writer below.
pub fn snapshot(
    selection: &[Uuid],
    activities: &[Value],
    request: &ExportRequest,
    generated_at: &str,
) -> Result<Vec<u8>, ApiError> {
    validate_selection(request)?;
    if selection != request.activity_ids || activities.len() != selection.len() {
        return Err(invalid_selection());
    }
    let policy = Policy {
        include_location: request.include_location,
        include_device_identifiers: request.include_device_identifiers,
    };
    let mut output = Vec::with_capacity(activities.len());
    let mut omissions = Vec::new();
    let mut transformations = Vec::new();
    for (id, activity) in selection.iter().zip(activities) {
        if activity["id"].as_str() != Some(id.to_string().as_str())
            || activity["decoded"]["schemaVersion"] != "2.0.0"
            || activity["normalized"]["schemaVersion"] != "2.0.0"
            || !activity["analysis"].is_object()
        {
            return Err(invalid_selection());
        }
        if !activity["historicalThresholds"].is_object()
            || activity["historicalThresholds"]["evidenceCutoff"]
                != activity["normalized"]["endTime"]
        {
            return Err(not_ready());
        }
        let (mut safe, removed) = privacy::project(activity, policy)?;
        if !safe["historicalThresholds"].is_null() {
            safe["historicalThresholds"] =
                super::thresholds::export_projection(&safe["historicalThresholds"]);
        }
        if !safe["analysis"]["thresholds"].is_null() {
            safe["analysis"]["thresholds"] =
                super::thresholds::export_projection(&safe["analysis"]["thresholds"]);
        }
        omissions.extend(removed.as_array().or_internal()?.iter().cloned());
        safe["shoes"] = activity.get("shoes").cloned().unwrap_or_else(|| json!([]));
        safe["runType"] = activity.get("runType").cloned().unwrap_or(Value::Null);
        if request.mode == ExportMode::Full {
            output.push(safe);
        } else {
            let normalized = &safe["normalized"];
            let analysis = &safe["analysis"];
            let choice: hr_zones::Choice =
                serde_json::from_value(activity["hrZoneChoice"].clone()).unwrap_or_default();
            let zones = hr_zones::edges(&choice, &activity["analysis"]);
            let (samples, transformation, stats) = coach_samples(normalized, analysis, zones);
            let extras = stats.extras(
                &normalized["summary"],
                &activity["fieldTestThreshold"],
                &activity["plannedWorkout"],
            );
            let mut coach = json!({"id":id,"startTime":normalized["startTime"],"endTime":normalized["endTime"],"subtype":normalized["subtype"],"summary":normalized["summary"],"laps":normalized["laps"],"segments":analysis["segments"],"samples":samples,"quality":analysis["quality"],"shoes":safe["shoes"],"runType":safe["runType"],"transformations":analysis["transformations"].as_array().cloned().unwrap_or_default()});
            coach["transformations"]
                .as_array_mut()
                .unwrap()
                .extend([transformation.clone(), coach_definitions()]);
            coach
                .as_object_mut()
                .unwrap()
                .extend(extras.as_object().unwrap().clone());
            transformations.push(json!({"activityId":id,"transformation":transformation}));
            output.push(coach);
        }
    }
    let mut document = json!({"schemaVersion":if request.mode == ExportMode::Coach {COACH_FORMAT_VERSION} else {"2.0.0"},"generatedAt":generated_at,"mode":request.mode,"privacy":{"includeLocation":request.include_location,"includeDeviceIdentifiers":request.include_device_identifiers},"selection":selection});
    document["activities"] = Value::Array(output);
    document["privacyOmissions"] = Value::Array(omissions);
    document["transformations"] = Value::Array(transformations);
    let mut bytes = serde_json::to_vec_pretty(&document).or_internal()?;
    bytes.push(b'\n');
    Ok(bytes)
}

struct ReadSnapshot {
    transaction: Transaction<'static, Postgres>,
    token: String,
    owner: String,
    ids: Vec<String>,
    length: u64,
    deadline: Instant,
}

struct ReadGuard {
    pool: PgPool,
    token: String,
    id: String,
    cancel: watch::Receiver<bool>,
}
static READERS: LazyLock<Mutex<HashMap<Uuid, Weak<ReadGuard>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
impl Drop for ReadGuard {
    fn drop(&mut self) {
        let pool = self.pool.clone();
        let token = self.token.clone();
        let id = self.id.clone();
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                // Failed cleanup keeps a Weak entry as proof of local drain.
                // Remote recovery requires native process-death proof.
                let cleanup=async{
                    let mut connection=ReadConnection::acquire(&pool).await?;
                    sqlx::query("UPDATE runs_exports SET meta=jsonb_set(jsonb_set(meta,'{activeReads}',COALESCE(meta->'activeReads','[]'::jsonb)-$2::text,true),'{readProcesses}',COALESCE(meta->'readProcesses','{}'::jsonb)-$2::text,true) WHERE token=$1")
                        .bind(token).bind(&id).execute(&mut *connection.connection).await?;
                    if let Ok(key)=Uuid::parse_str(&id) && let Ok(mut readers)=READERS.lock(){readers.remove(&key);}
                    connection.finish().await
                };
                let _=tokio::time::timeout(Duration::from_secs(5),cleanup).await;
            });
        }
    }
}

struct TransportBytes {
    bytes: Vec<u8>,
    _guard: Arc<ReadGuard>,
}
impl AsRef<[u8]> for TransportBytes {
    fn as_ref(&self) -> &[u8] {
        &self.bytes
    }
}
struct GuardedStream {
    inner: StreamPin<Box<dyn Stream<Item = Result<Bytes, io::Error>> + Send>>,
    _guard: Arc<ReadGuard>,
}
impl Stream for GuardedStream {
    type Item = Result<Bytes, io::Error>;
    fn poll_next(
        mut self: StreamPin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Self::Item>> {
        self.inner.as_mut().poll_next(context)
    }
}
struct ReadLease {
    pool: PgPool,
    token: String,
    owner: String,
    length: u64,
    offset: u64,
    position: i64,
    guard: Arc<ReadGuard>,
}

fn monitor_read(
    pool: PgPool,
    owner: String,
    token: String,
    ids: Vec<String>,
    deadline: Instant,
    signal: watch::Sender<bool>,
) {
    tokio::spawn(async move {
        loop {
            let check = async {
                let mut connection = ReadConnection::acquire(&pool).await?;
                let live=sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM runs_exports WHERE owner_id=$1 AND token=$2 AND NOT revoked AND expires_at>clock_timestamp() AND meta->>'policyVersion'=$3)").bind(&owner).bind(&token).bind(privacy::POLICY_VERSION)
                    .fetch_one(&mut *connection.connection).await?;
                let deleted = sqlx::query_scalar::<_, bool>(AFFECTED_TOMBSTONES)
                    .bind(&owner)
                    .bind(&ids)
                    .fetch_one(&mut *connection.connection)
                    .await?;
                connection.finish().await?;
                Ok::<_, sqlx::Error>(live && !deleted)
            };
            let live = tokio::select! {
                _=signal.closed()=>return,
                _=tokio::time::sleep_until(deadline.into())=>false,
                result=tokio::time::timeout(Duration::from_secs(5),check)=>match result {
                    Ok(Ok(live)) => live,
                    Ok(Err(error)) => {
                        tracing::error!(
                            cause = %database_cause(&error),
                            "export download monitor failed"
                        );
                        false
                    }
                    Err(elapsed) => {
                        tracing::error!(cause = %elapsed, "export download monitor failed");
                        false
                    }
                },
            };
            if !live {
                let _ = signal.send(true);
                return;
            }
            tokio::select! {
                _=signal.closed()=>return,
                _=tokio::time::sleep_until(deadline.into())=>{let _=signal.send(true);return;},
                _=tokio::time::sleep(Duration::from_millis(100))=>{},
            }
        }
    });
}

pub(crate) async fn recover_readers(pool: &PgPool, owner: Option<&str>) -> Result<(), ApiError> {
    let mut connection = ReadConnection::acquire(pool)
        .await
        .map_err(|error| recovery_failed(error))?;
    let rows=sqlx::query("SELECT token,meta::text AS meta FROM runs_exports WHERE ($1::text IS NULL OR owner_id=$1) AND COALESCE(meta->'activeReads','[]'::jsonb)<>'[]'::jsonb")
        .bind(owner).fetch_all(&mut *connection.connection).await.map_err(|error|recovery_failed(error))?;
    for row in rows {
        let token: String = row
            .try_get("token")
            .map_err(|error| recovery_failed(error))?;
        let text: String = row
            .try_get("meta")
            .map_err(|error| recovery_failed(error))?;
        let meta: Value = serde_json::from_str(&text)
            .map_err(|error| recovery_failed(Cause::from(error).context("unreadable meta")))?;
        let Some(ids) = meta["activeReads"].as_array() else {
            continue;
        };
        for id in ids {
            let Some(id) = id.as_str() else { continue };
            let process = meta["readProcesses"][id].clone();
            let Ok(identity) = serde_json::from_value::<super::ReaderProcess>(process.clone())
            else {
                continue;
            };
            let local_drained = super::reader_process().is_ok_and(|local| local == &identity)
                && Uuid::parse_str(id).ok().is_some_and(|key| {
                    READERS.lock().ok().is_some_and(|readers| {
                        readers
                            .get(&key)
                            .is_some_and(|guard| guard.upgrade().is_none())
                    })
                });
            if !local_drained && !super::reader_is_dead(&identity) {
                continue;
            }
            sqlx::query("UPDATE runs_exports SET meta=jsonb_set(jsonb_set(meta,'{activeReads}',COALESCE(meta->'activeReads','[]'::jsonb)-$2::text,true),'{readProcesses}',COALESCE(meta->'readProcesses','{}'::jsonb)-$2::text,true) WHERE token=$1 AND meta->'readProcesses'->$2::text=$3::jsonb")
                .bind(&token).bind(id).bind(process.to_string()).execute(&mut *connection.connection).await.map_err(|error|recovery_failed(error))?;
            if local_drained
                && let Ok(key) = Uuid::parse_str(id)
                && let Ok(mut readers) = READERS.lock()
            {
                readers.remove(&key);
            }
        }
    }
    connection
        .finish()
        .await
        .map_err(|error| recovery_failed(error))?;
    Ok(())
}

/// Deletes expired exports of every owner that no reader still holds. A reader that
/// cannot be proven dead counts as active, the same fence as erasure.
pub async fn delete_expired(pool: &PgPool) -> Result<u64, ApiError> {
    recover_readers(pool, None).await?;
    let mut connection = ReadConnection::acquire(pool).await.or_internal()?;
    let mut deleted = 0;
    loop {
        // MATERIALIZED keeps the planner from re-running the locking LIMIT per row.
        let batch = sqlx::query("WITH batch AS MATERIALIZED (SELECT token FROM runs_exports WHERE expires_at<=clock_timestamp() AND COALESCE(meta->'activeReads','[]'::jsonb)='[]'::jsonb LIMIT 10 FOR UPDATE SKIP LOCKED) DELETE FROM runs_exports e USING batch WHERE e.token=batch.token")
            .execute(&mut *connection.connection)
            .await
            .or_internal()?
            .rows_affected();
        if batch == 0 {
            break;
        }
        deleted += batch;
    }
    connection.finish().await.or_internal()?;
    Ok(deleted)
}

async fn read_lease(
    pool: &PgPool,
    owner: Uuid,
    token: &str,
) -> Result<(ReadSnapshot, String), ApiError> {
    if Uuid::parse_str(token).is_err() {
        return Err(unavailable());
    }
    let owner = owner.to_string();
    let mut transaction = pool.begin().await.or_internal()?;
    sqlx::query("SET LOCAL statement_timeout='30s'")
        .execute(&mut *transaction)
        .await
        .or_internal()?;
    sqlx::query("SET LOCAL idle_in_transaction_session_timeout='5s'")
        .execute(&mut *transaction)
        .await
        .or_internal()?;
    sqlx::query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))")
        .bind(&owner)
        .execute(&mut *transaction)
        .await
        .or_internal()?;
    let row=sqlx::query("SELECT activity_ids,manifest_ids,byte_length,mode,extract(epoch FROM expires_at-clock_timestamp())::double precision AS remaining FROM runs_exports WHERE token=$1 AND owner_id=$2 AND NOT revoked AND expires_at>clock_timestamp() AND meta->>'policyVersion'=$3")
        .bind(token).bind(&owner).bind(privacy::POLICY_VERSION).fetch_optional(&mut *transaction).await.or_internal()?.ok_or_else(unavailable)?;
    let ids = row
        .try_get::<Vec<String>, _>("activity_ids")
        .or_internal()?;
    let pinned = row
        .try_get::<Vec<String>, _>("manifest_ids")
        .or_internal()?;
    let length = u64::try_from(row.try_get::<i64, _>("byte_length").or_internal()?)
        // Hidden: only a negative stored length fails here, and that row is unusable.
        .map_err(|_negative| unavailable())?;
    let mode = row.try_get::<String, _>("mode").or_internal()?;
    let activities =
        sqlx::query("SELECT id FROM runs_activities WHERE owner_id=$1 AND id=ANY($2) FOR SHARE")
            .bind(&owner)
            .bind(&ids)
            .fetch_all(&mut *transaction)
            .await
            .or_internal()?;
    let count:i64=sqlx::query_scalar("SELECT count(*) FROM unnest($2::text[],$3::text[]) AS pin(activity_id,manifest_id) JOIN runs_manifests m ON m.owner_id=$1 AND m.activity_id=pin.activity_id AND m.id=pin.manifest_id")
        .bind(&owner).bind(&ids).bind(&pinned).fetch_one(&mut *transaction).await.or_internal()?;
    if length == 0
        || ids.is_empty()
        || ids.iter().collect::<HashSet<_>>().len() != ids.len()
        || activities.len() != ids.len()
        || pinned.len() != ids.len()
        || count != ids.len() as i64
        || !matches!(mode.as_str(), "coach" | "full")
    {
        return Err(unavailable());
    }
    let deleted: bool = sqlx::query_scalar(AFFECTED_TOMBSTONES)
        .bind(&owner)
        .bind(&ids)
        .fetch_one(&mut *transaction)
        .await
        .or_internal()?;
    if deleted {
        return Err(unavailable());
    }
    // Transport budget, not a client throttle. TTL remains the upper bound.
    let seconds = (30 + length.div_ceil(5 * 1024 * 1024)) as f64;
    let remaining = row.try_get::<f64, _>("remaining").or_internal()?;
    if !remaining.is_finite() || remaining <= 0.0 {
        return Err(unavailable());
    }
    let duration = Duration::from_secs_f64(seconds.min(remaining));
    Ok((
        ReadSnapshot {
            transaction,
            token: token.to_owned(),
            owner,
            ids,
            length,
            deadline: Instant::now() + duration,
        },
        mode,
    ))
}

fn export_response(body: Body, length: u64, mode: &str) -> Result<Response, ApiError> {
    let mut response = Response::new(body);
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&length.to_string()).or_internal()?,
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename=\"runs-{mode}.json\""))
            .or_internal()?,
    );
    Ok(response)
}

pub async fn serve_head(pool: &PgPool, owner: Uuid, token: &str) -> Result<Response, ApiError> {
    let (lease, mode) = read_lease(pool, owner, token).await?;
    let length = lease.length;
    lease.transaction.rollback().await.or_internal()?;
    export_response(Body::empty(), length, &mode)
}

pub async fn serve(pool: &PgPool, owner: Uuid, token: &str) -> Result<Response, ApiError> {
    let (mut snapshot, mode) = read_lease(pool, owner, token).await?;
    let length = snapshot.length;
    let registry_id = Uuid::new_v4();
    let id = registry_id.to_string();
    let identity = serde_json::to_string(super::reader_process().or_internal()?).or_internal()?;
    let registered=sqlx::query("UPDATE runs_exports SET meta=jsonb_set(jsonb_set(meta,'{activeReads}',COALESCE(meta->'activeReads','[]'::jsonb)||jsonb_build_array($3::text),true),'{readProcesses}',COALESCE(meta->'readProcesses','{}'::jsonb)||jsonb_build_object($3::text,$4::jsonb),true) WHERE token=$1 AND owner_id=$2 AND NOT revoked AND expires_at>clock_timestamp() AND meta->>'policyVersion'=$5 AND jsonb_typeof(COALESCE(meta->'activeReads','[]'::jsonb))='array' AND jsonb_typeof(COALESCE(meta->'readProcesses','{}'::jsonb))='object'")
        .bind(&snapshot.token).bind(&snapshot.owner).bind(&id).bind(identity).bind(privacy::POLICY_VERSION).execute(&mut *snapshot.transaction).await.or_internal()?;
    if registered.rows_affected() != 1 {
        return Err(unavailable());
    }
    let (signal, cancel) = watch::channel(false);
    let guard = Arc::new(ReadGuard {
        pool: pool.clone(),
        token: snapshot.token.clone(),
        id,
        cancel,
    });
    READERS
        .lock()
        .or_internal()?
        .insert(registry_id, Arc::downgrade(&guard));
    snapshot.transaction.commit().await.or_internal()?;
    monitor_read(
        pool.clone(),
        snapshot.owner.clone(),
        snapshot.token.clone(),
        snapshot.ids,
        snapshot.deadline,
        signal,
    );
    let lease = ReadLease {
        pool: pool.clone(),
        token: snapshot.token,
        owner: snapshot.owner,
        length,
        offset: 0,
        position: 0,
        guard: guard.clone(),
    };
    let inner = stream::try_unfold(lease, |mut lease| async move {
        let mut cancel = lease.guard.cancel.clone();
        if *cancel.borrow() {
            return Err(io_error("export revoked"));
        }
        let fetch = async {
            let mut connection = ReadConnection::acquire(&lease.pool).await?;
            let row=sqlx::query(concat!("SELECT e.byte_length,c.payload FROM runs_exports e LEFT JOIN runs_export_chunks c ON c.token=e.token AND c.position=$3 WHERE e.owner_id=$1 AND e.token=$2 AND NOT e.revoked AND e.expires_at>clock_timestamp() AND e.meta->>'policyVersion'=$4 AND NOT ",affected_tombstones!("e.activity_ids")))
                .bind(&lease.owner).bind(&lease.token).bind(lease.position).bind(privacy::POLICY_VERSION).fetch_optional(&mut *connection.connection).await?;
            connection.finish().await?;
            Ok::<_, sqlx::Error>(row)
        };
        let row = tokio::select! {
            biased;
            _=cancel.changed()=>return Err(io_error("export revoked")),
            result=tokio::time::timeout(Duration::from_secs(30),fetch)=>result
                .map_err(|elapsed|stream_failed("export read timed out",elapsed))?.map_err(|error|stream_failed("export read failed",error))?.ok_or_else(||io_error("export revoked"))?,
        };
        if *cancel.borrow() {
            return Err(io_error("export revoked"));
        }
        let declared = row
            .try_get::<i64, _>("byte_length")
            .map_err(|error| stream_failed("export integrity failed", error))?;
        if u64::try_from(declared).ok() != Some(lease.length) {
            return Err(io_error("export integrity failed"));
        }
        let bytes = row
            .try_get::<Option<Vec<u8>>, _>("payload")
            .map_err(|error| stream_failed("export integrity failed", error))?;
        if lease.offset == lease.length {
            if bytes.is_some() {
                return Err(io_error("export integrity failed"));
            }
            return Ok(None);
        }
        let bytes = bytes.ok_or_else(|| io_error("export incomplete"))?;
        if bytes.is_empty()
            || bytes.len() > CHUNK_BYTES
            || bytes.len() as u64 > lease.length - lease.offset
        {
            return Err(io_error("export integrity failed"));
        }
        lease.offset += bytes.len() as u64;
        lease.position += 1;
        let bytes = Bytes::from_owner(TransportBytes {
            bytes,
            _guard: lease.guard.clone(),
        });
        Ok(Some((bytes, lease)))
    });
    export_response(
        Body::from_stream(GuardedStream {
            inner: Box::pin(inner),
            _guard: guard,
        }),
        length,
        &mode,
    )
}

const METRICS: &[&str] = &[
    "speedMps",
    "paceSecondsPerKm",
    "heartRateBpm",
    "powerWatts",
    "cadenceStepsPerMinute",
    "altitudeMeters",
    "distanceMeters",
];

const EXTREME_METRICS: [&str; 3] = ["paceSecondsPerKm", "heartRateBpm", "powerWatts"];

fn add_boundaries(boundaries: &mut Vec<f64>, entity: &Value) {
    for key in ["startElapsedSeconds", "endElapsedSeconds", "elapsedSeconds"] {
        if let Some(value) = entity[key].as_f64().filter(|n| n.is_finite()) {
            boundaries.push(value);
        }
    }
}
fn analysis_boundaries(analysis: &Value) -> Vec<f64> {
    let mut boundaries = Vec::new();
    for values in [
        &analysis["segments"],
        &analysis["quality"]["gaps"],
        &analysis["quality"]["pauses"],
        &analysis["quality"]["timerPauseIntervals"],
    ] {
        if let Some(values) = values.as_array() {
            for value in values {
                add_boundaries(&mut boundaries, value);
            }
        }
    }
    boundaries
}
fn aggregation_transformation(source_count: u64, output_count: u64) -> Value {
    json!({"kind":"sampleAggregation","method":"left_hold_time_weighted_split_at_boundary","resolutionSeconds":30,"gapLimitSeconds":5,"sourceCount":source_count,"outputCount":output_count,"precision":"unrounded JSON numbers","boundaries":["lap","segment","repeat","pause","gap","timer_event"],"sourceCountDefinition":"Each interval counts distinct contributing source rows; a row split at a boundary contributes to both intervals. Root sourceCount counts original rows once.","missingHandling":"Missing metrics contribute no duration. No weight bridges pauses or gaps. Interval weights split at boundaries. Recorded end values remain separate; terminal rows gain no invented duration."})
}

#[derive(Default)]
struct Bucket {
    start: Option<f64>,
    end: Option<f64>,
    timer: Option<bool>,
    sources: u64,
    last_index: Option<u64>,
    first: [Option<f64>; 7],
    last: [Option<f64>; 7],
    sums: [f64; 7],
    coverage: [f64; 7],
    min: [Option<f64>; 7],
    max: [Option<f64>; 7],
}
impl Bucket {
    fn add(&mut self, index: u64, sample: &Value, start: Option<f64>, end: Option<f64>) {
        let metrics: [Option<f64>; 7] = std::array::from_fn(|i| sample[METRICS[i]].as_f64());
        if self.sources == 0 {
            self.start = start;
            self.timer = sample["timerRunning"].as_bool();
            self.first = metrics;
        }
        if self.last_index != Some(index) {
            self.sources += 1;
            self.last_index = Some(index);
        }
        self.end = end;
        self.last = metrics;
        if let (Some(start), Some(end)) = (start, end) {
            let duration = (end - start).max(0.0);
            for (i, value) in metrics.iter().enumerate() {
                if let Some(value) = value {
                    self.sums[i] += value * duration;
                    self.coverage[i] += duration;
                    if duration > 0.0 {
                        self.min[i] = Some(self.min[i].map_or(*value, |m| m.min(*value)));
                        self.max[i] = Some(self.max[i].map_or(*value, |m| m.max(*value)));
                    }
                }
            }
        }
    }
    fn value(self, extremes: &[&str]) -> Value {
        let mut value = json!({"startElapsedSeconds":self.start,"endElapsedSeconds":self.end,"timerRunning":self.timer,"sourceCount":self.sources,"metricCoverageSeconds":{},"recordedEndValues":{},"extremes":{}});
        for (i, metric) in METRICS.iter().enumerate() {
            value[*metric] = json!(if self.coverage[i] > 0.0 {
                Some(self.sums[i] / self.coverage[i])
            } else if self.sources == 1 {
                self.first[i]
            } else {
                None
            });
            value["metricCoverageSeconds"][*metric] = json!(self.coverage[i]);
            value["recordedEndValues"][*metric] = json!(self.last[i]);
            if extremes.contains(metric) {
                let single =
                    (self.coverage[i] == 0.0 && self.sources == 1).then_some(self.first[i]);
                value["extremes"][*metric] = json!({"min":single.unwrap_or(self.min[i]),"max":single.unwrap_or(self.max[i])});
            }
        }
        value
    }
}

#[derive(Clone, Default)]
struct Mean {
    sum: f64,
    seconds: f64,
}
impl Mean {
    fn add(&mut self, value: Option<f64>, seconds: f64) {
        if let Some(value) = value {
            self.sum += value * seconds;
            self.seconds += seconds;
        }
    }
    fn get(&self) -> Option<f64> {
        (self.seconds > 0.0).then_some(self.sum / self.seconds)
    }
}

/// Seconds per HR zone; bucket `i` holds `edges[i-1] <= bpm < edges[i]`.
#[derive(Clone)]
struct ZoneSeconds {
    seconds: Vec<f64>,
    no_heart_rate: f64,
}
impl ZoneSeconds {
    fn new(edges: Option<&[i64]>) -> Self {
        Self {
            seconds: vec![0.0; edges.map_or(0, |e| e.len() + 1)],
            no_heart_rate: 0.0,
        }
    }
    fn add(&mut self, edges: Option<&[i64]>, heart_rate: Option<f64>, seconds: f64) {
        match (edges, heart_rate) {
            (Some(edges), Some(bpm)) => {
                self.seconds[edges.partition_point(|edge| (*edge as f64) <= bpm)] += seconds
            }
            _ => self.no_heart_rate += seconds,
        }
    }
    fn value(&self, known: bool) -> Value {
        json!({"seconds":known.then_some(&self.seconds),"noHeartRateSeconds":self.no_heart_rate})
    }
}

struct LapAcc {
    meta: Value,
    start: f64,
    end: f64,
    timer_running: f64,
    heart_rate: Mean,
    speed: Mean,
    max_heart_rate: Option<f64>,
    halves: [(Mean, Mean); 2],
    zones: ZoneSeconds,
}

/// Per-lap and whole-activity statistics over the same boundary-split pieces as the 30 s intervals.
struct Stats {
    source: &'static str,
    edges: Option<Vec<i64>>,
    laps: Vec<LapAcc>,
    zones: ZoneSeconds,
    timer_running: f64,
    first_distance: Option<f64>,
    last_distance: Option<f64>,
}
impl Stats {
    fn new(laps: &[Value], source: &'static str, edges: Option<Vec<i64>>) -> Self {
        let laps = laps
            .iter()
            .map(|lap| {
                let bound = |key| lap[key].as_f64().unwrap_or(f64::NAN);
                LapAcc {
                    meta: json!({"index":lap["index"],"startElapsedSeconds":lap["startElapsedSeconds"],"endElapsedSeconds":lap["endElapsedSeconds"],"timerTimeSeconds":lap["summary"]["timerTimeSeconds"],"distanceMeters":lap["summary"]["distanceMeters"]}),
                    start: bound("startElapsedSeconds"),
                    end: bound("endElapsedSeconds"),
                    timer_running: 0.0,
                    heart_rate: Mean::default(),
                    speed: Mean::default(),
                    max_heart_rate: None,
                    halves: Default::default(),
                    zones: ZoneSeconds::new(edges.as_deref()),
                }
            })
            .collect();
        Self {
            source,
            zones: ZoneSeconds::new(edges.as_deref()),
            edges,
            laps,
            timer_running: 0.0,
            first_distance: None,
            last_distance: None,
        }
    }
    fn observe(&mut self, sample: &Value) {
        if let Some(distance) = sample["distanceMeters"].as_f64() {
            self.first_distance.get_or_insert(distance);
            self.last_distance = Some(distance);
        }
    }
    fn add(&mut self, sample: &Value, start: f64, end: f64) {
        let seconds = end - start;
        if seconds <= 0.0 {
            return;
        }
        let (heart_rate, speed) = (sample["heartRateBpm"].as_f64(), sample["speedMps"].as_f64());
        self.timer_running += seconds;
        self.zones.add(self.edges.as_deref(), heart_rate, seconds);
        let edges = self.edges.as_deref();
        let Some(lap) = self
            .laps
            .iter_mut()
            .find(|lap| lap.start <= start && start < lap.end)
        else {
            return;
        };
        lap.timer_running += seconds;
        lap.heart_rate.add(heart_rate, seconds);
        lap.speed.add(speed, seconds);
        lap.zones.add(edges, heart_rate, seconds);
        if let Some(bpm) = heart_rate {
            lap.max_heart_rate = Some(lap.max_heart_rate.map_or(bpm, |m| m.max(bpm)));
        }
        let middle = (lap.start + lap.end) / 2.0;
        for (half, (from, to)) in [(0, (start, end.min(middle))), (1, (start.max(middle), end))] {
            if to > from {
                lap.halves[half].0.add(heart_rate, to - from);
                lap.halves[half].1.add(speed, to - from);
            }
        }
    }
    fn lap_values(&self) -> Vec<Value> {
        let known = self.edges.is_some();
        self.laps
            .iter()
            .map(|lap| {
                let mut value = lap.meta.clone();
                let speed = lap.speed.get();
                value["averageHeartRateBpm"] = json!(lap.heart_rate.get());
                value["maxHeartRateBpm"] = json!(lap.max_heart_rate);
                value["averagePaceSecondsPerKm"] = json!(speed.filter(|s| *s > 0.0).map(|s| 1000.0 / s));
                value["recordTimerRunningSeconds"] = json!(lap.timer_running);
                value["hrDrift"] = match (lap.halves[0].0.get(), lap.halves[0].1.get(), lap.halves[1].0.get(), lap.halves[1].1.get()) {
                    (Some(h1), Some(s1), Some(h2), Some(s2)) if h1 > 0.0 && h2 > 0.0 && s1 > 0.0 => {
                        let (first, second) = (s1 / h1, s2 / h2);
                        json!({"firstHalfHeartRateBpm":h1,"secondHalfHeartRateBpm":h2,"firstHalfSpeedMps":s1,"secondHalfSpeedMps":s2,"heartRateChangeBpm":h2-h1,"decouplingPercent":(first-second)/first*100.0})
                    }
                    _ => Value::Null,
                };
                value["hrZones"] = lap.zones.value(known);
                value
            })
            .collect()
    }
}

/// Per-activity context the export reads outside the run revisions.
#[derive(Default)]
struct CoachContext {
    zone_choice: hr_zones::Choice,
    plan: Value,
    field_test: Value,
}

/// The current Field-test Threshold (ADR 0009) with the zone edges taken from its LTHR (ADR 0010).
/// `current` is null until the runner has a test or a typed value; coach JSON and the MCP read tool share it.
pub async fn field_test_threshold(pool: &PgPool, owner: Uuid) -> Result<Value, ApiError> {
    let (current, _) = super::field_test_current::current(pool, owner)
        .await
        .or_internal()?;
    let edges = current
        .as_ref()
        .and_then(|current| current.lthr_bpm)
        .map(hr_zones::lthr_edges);
    Ok(
        json!({"current":current,"zoneEdgesBpm":edges,"zoneRule":"Five zones from LTHR: Z1 below 85%, Z2 85-89%, Z3 90-94%, Z4 95-99%, Z5 100% and above; zoneEdgesBpm are the four boundaries between them."}),
    )
}

async fn coach_context(
    pool: &PgPool,
    transaction: &mut Transaction<'static, Postgres>,
    owner: &str,
    activity: &str,
) -> Result<CoachContext, ApiError> {
    let zone_choice = hr_zones::choice(pool, owner).await?;
    let plan = sqlx::query("SELECT title,kind,slot,date::text AS date,target_duration_seconds,target_distance_meters,intensity,notes,match_source FROM planned_workouts WHERE owner_id=$1 AND matched_run_activity_id=$2")
        .bind(owner).bind(activity).fetch_optional(&mut **transaction).await.or_internal()?
        .map(|row| -> Result<Value, sqlx::Error> {
            Ok(json!({"title":row.try_get::<String,_>("title")?,"kind":row.try_get::<String,_>("kind")?,"slot":row.try_get::<Option<String>,_>("slot")?,"date":row.try_get::<String,_>("date")?,"targetDurationSeconds":row.try_get::<Option<i32>,_>("target_duration_seconds")?,"targetDistanceMeters":row.try_get::<Option<i32>,_>("target_distance_meters")?,"intensity":row.try_get::<Option<String>,_>("intensity")?,"notes":row.try_get::<Option<String>,_>("notes")?,"matchSource":row.try_get::<String,_>("match_source")?}))
        })
        .transpose().or_internal()?;
    let field_test = field_test_threshold(pool, Uuid::parse_str(owner).or_internal()?).await?;
    Ok(CoachContext {
        field_test,
        zone_choice,
        plan: plan.unwrap_or(Value::Null),
    })
}

const COACH_FORMAT_VERSION: &str = "2.2.0";

/// The effective Run Type of one activity and who set it: {"name","source"} with source user, ai or plan; null when none.
async fn run_type_value(
    transaction: &mut Transaction<'static, Postgres>,
    owner: &str,
    activity: &str,
) -> Result<Value, ApiError> {
    let row = sqlx::query("SELECT COALESCE(own.name,pt.name) AS name, CASE WHEN own.id IS NOT NULL THEN a.run_type_source WHEN pt.id IS NOT NULL THEN 'plan' END AS source FROM runs_activities a LEFT JOIN run_types own ON own.id=a.run_type_id AND own.owner_id=a.owner_id LEFT JOIN LATERAL (SELECT rt.id,rt.name FROM planned_workouts p JOIN run_types rt ON rt.id=p.run_type_id AND rt.owner_id=p.owner_id WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1) pt ON true WHERE a.owner_id=$1 AND a.id=$2")
        .bind(owner).bind(activity).fetch_optional(&mut **transaction).await.or_internal()?;
    let Some(row) = row else {
        return Ok(Value::Null);
    };
    let name = row.try_get::<Option<String>, _>("name").or_internal()?;
    let source = row.try_get::<Option<String>, _>("source").or_internal()?;
    Ok(name.map_or(Value::Null, |name| json!({"name":name,"source":source})))
}

/// Shoes worn on one activity: (brand/model/nickname, distance; None = whole activity).
async fn shoe_rows(
    transaction: &mut Transaction<'static, Postgres>,
    owner: &str,
    activity: &str,
) -> Result<Vec<(Value, Option<f64>, String)>, ApiError> {
    sqlx::query(sqlx::AssertSqlSafe(format!("SELECT s.brand,s.model,s.nickname,{} AS name,u.distance_meters FROM shoe_usages u JOIN shoes s ON s.id=u.shoe_id AND s.owner_id=u.owner_id WHERE u.owner_id=$1 AND u.activity_id=$2", crate::routes::shoes::DISPLAY_NAME_SQL)))
        .bind(owner).bind(activity).fetch_all(&mut **transaction).await.or_internal()?
        .into_iter()
        .map(|row| -> Result<_, sqlx::Error> {
            Ok((json!({"brand":row.try_get::<String,_>("brand")?,"model":row.try_get::<String,_>("model")?,"nickname":row.try_get::<Option<String>,_>("nickname")?}), row.try_get::<Option<f64>,_>("distance_meters")?, row.try_get::<String,_>("name")?))
        })
        .collect::<Result<_, _>>().or_internal()
}

/// Export `shoes` array: whole-activity usages take the activity distance; distance desc, then name.
fn resolve_shoes(rows: &[(Value, Option<f64>, String)], activity_distance: Option<f64>) -> Value {
    let mut shoes: Vec<(Value, &str)> = rows
        .iter()
        .map(|(shoe, distance, name)| {
            let mut shoe = shoe.clone();
            shoe["distanceMeters"] = json!(distance.or(activity_distance));
            (shoe, name.as_str())
        })
        .collect();
    shoes.sort_by(|(a, a_name), (b, b_name)| {
        let distance = |shoe: &Value| shoe["distanceMeters"].as_f64().unwrap_or(0.0);
        distance(b)
            .total_cmp(&distance(a))
            .then_with(|| a_name.cmp(b_name))
    });
    Value::Array(shoes.into_iter().map(|(shoe, _)| shoe).collect())
}
const DISTANCE_MISMATCH_THRESHOLD: f64 = 0.05;

fn coach_definitions() -> Value {
    json!({"kind":"coachFormat","version":COACH_FORMAT_VERSION,
        "intervalExtremes":"extremes.<metric>.{min,max} are the lowest and highest recorded values held over each 30 s interval, using the same boundary split as the time-weighted mean.",
        "lapStats":"Per Garmin lap from records inside [startElapsedSeconds,endElapsedSeconds). averageHeartRateBpm and averagePaceSecondsPerKm are time-weighted over timer-running record intervals (pace = 1000 / time-weighted mean speed). timerTimeSeconds and distanceMeters are the lap's own summary values; recordTimerRunningSeconds is the timer-running time covered by records.",
        "hrDrift":"Pace:HR decoupling per lap. The lap is cut at its elapsed-time midpoint; each half gets time-weighted mean heart rate H and speed S. decouplingPercent = ((S1/H1) - (S2/H2)) / (S1/H1) * 100. Positive means heart rate rose relative to speed in the second half. Null when either half lacks heart rate or speed.",
        "hrZones":"Seconds at each zone bucket i, edges[i-1] <= bpm < edges[i], over timer-running record intervals. noHeartRateSeconds covers intervals without heart rate, so seconds plus noHeartRateSeconds equals timerRunningSeconds. source is user (saved custom edges), lthr (edges from the current Field-test LTHR), device (session time_in_zone edges) or unknown (no zone seconds); it follows the zone source the runner chose.",
        "distanceCheck":"Session distance is compared with the sum of lap distances and with last minus first record distance. status is mismatch when either differs by more than 5% of the larger value. Every value is reported; none is chosen.",
        "provenance":"Labels: Recorded Metric (a value present in the FIT, including values the device computed; not a direct physiological measurement), Device-reported Threshold (a threshold or setting the device wrote in the FIT; not an LT Estimate), Derived Analysis (computed by Runner's Garage from the activity data), Planned (a plan entered by the owner or the AI; neither recorded nor derived), unknown (none of these, such as zone edges the user saved). Entries apply to a section or to a nested path; the most specific path wins."})
}

fn provenance() -> Value {
    json!({"summary":"Recorded Metric","summary.derived":"Derived Analysis","laps":"Recorded Metric","laps[].summary.derived":"Derived Analysis",
        "samples":"Derived Analysis","samples[].recordedEndValues":"Recorded Metric","lapStats":"Derived Analysis","lapStats[].distanceMeters":"Recorded Metric","lapStats[].timerTimeSeconds":"Recorded Metric","hrZones":"Derived Analysis","hrZones.boundariesBpm":"Recorded Metric when source is device, Derived Analysis when source is lthr, unknown when source is user",
        "segments":"Derived Analysis","quality":"Derived Analysis","fieldTestThreshold":"Derived Analysis when current.source is latest-test or average-of-two, unknown when it is manual or ai (a value typed by the runner or set by the AI, not computed)",
        "dataQuality":"Derived Analysis","dataQuality.distanceCheck.sessionMeters":"Recorded Metric","dataQuality.distanceCheck.lapSumMeters":"Recorded Metric","dataQuality.distanceCheck.recordDeltaMeters":"Recorded Metric",
        "plannedWorkout":"Planned"})
}

struct Coach {
    boundaries: Vec<f64>,
    pending: Option<(u64, Value)>,
    bucket: Bucket,
    key: Option<(i64, usize, Option<bool>, u64)>,
    epoch: u64,
    sources: u64,
    outputs: u64,
    stats: Stats,
    /// Interval length in seconds; the coach export uses 30.
    resolution: f64,
    /// Metrics that get min/max per interval.
    extremes: &'static [&'static str],
}
impl Coach {
    fn new(
        mut boundaries: Vec<f64>,
        laps: &[Value],
        zones: (&'static str, Option<Vec<i64>>),
    ) -> Self {
        boundaries.sort_by(f64::total_cmp);
        boundaries.dedup();
        Self {
            boundaries,
            pending: None,
            bucket: Bucket::default(),
            key: None,
            epoch: 0,
            sources: 0,
            outputs: 0,
            stats: Stats::new(laps, zones.0, zones.1),
            resolution: 30.0,
            extremes: &EXTREME_METRICS,
        }
    }
    fn flush(
        &mut self,
        emit: &mut dyn FnMut(Value) -> Result<(), ApiError>,
    ) -> Result<(), ApiError> {
        if self.bucket.sources > 0 {
            emit(std::mem::take(&mut self.bucket).value(self.extremes))?;
            self.outputs += 1;
        }
        Ok(())
    }
    fn push(
        &mut self,
        sample: Value,
        emit: &mut dyn FnMut(Value) -> Result<(), ApiError>,
    ) -> Result<(), ApiError> {
        let index = self.sources;
        self.sources += 1;
        self.stats.observe(&sample);
        if let Some((old_index, previous)) = self.pending.take() {
            self.interval(old_index, &previous, Some(&sample), emit)?;
        }
        self.pending = Some((index, sample));
        Ok(())
    }
    fn interval(
        &mut self,
        index: u64,
        sample: &Value,
        next: Option<&Value>,
        emit: &mut dyn FnMut(Value) -> Result<(), ApiError>,
    ) -> Result<(), ApiError> {
        let Some(mut cursor) = sample["elapsedSeconds"].as_f64() else {
            self.flush(emit)?;
            self.bucket.add(index, sample, None, None);
            self.flush(emit)?;
            self.key = None;
            self.epoch += 1;
            return Ok(());
        };
        let next_time = next.and_then(|sample| sample["elapsedSeconds"].as_f64());
        let continuous = next_time.is_some_and(|end| end > cursor && end - cursor <= 5.0);
        let end = next_time
            .filter(|_| continuous && sample["timerRunning"].as_bool() != Some(false))
            .unwrap_or(cursor);
        loop {
            let boundary = self.boundaries.partition_point(|value| *value <= cursor);
            let bucket = (cursor / self.resolution).floor() as i64;
            let key = Some((
                bucket,
                boundary,
                sample["timerRunning"].as_bool(),
                self.epoch,
            ));
            if self.key != key {
                self.flush(emit)?;
            }
            let stop = end
                .min((bucket as f64 + 1.0) * self.resolution)
                .min(self.boundaries.get(boundary).copied().unwrap_or(end));
            self.bucket
                .add(index, sample, Some(cursor), Some(stop.max(cursor)));
            self.stats.add(sample, cursor, stop.max(cursor));
            self.key = key;
            if stop >= end || stop <= cursor {
                break;
            }
            cursor = stop;
        }
        if next.is_some()
            && (!continuous
                || next.is_some_and(|next| sample["timerRunning"] != next["timerRunning"]))
        {
            self.flush(emit)?;
            self.key = None;
            self.epoch += 1;
        }
        Ok(())
    }
    fn finish(
        &mut self,
        emit: &mut dyn FnMut(Value) -> Result<(), ApiError>,
    ) -> Result<Value, ApiError> {
        if let Some((index, sample)) = self.pending.take() {
            self.interval(index, &sample, None, emit)?;
        }
        self.flush(emit)?;
        Ok(aggregation_transformation(self.sources, self.outputs))
    }

    /// Sections that need the whole activity; computed once the samples have streamed.
    fn extras(&self, summary: &Value, field_test: &Value, plan: &Value) -> Value {
        let stats = &self.stats;
        let laps = stats.lap_values();
        let session = summary["distanceMeters"].as_f64();
        let lap_distances: Vec<f64> = laps
            .iter()
            .filter_map(|lap| lap["distanceMeters"].as_f64())
            .collect();
        let lap_sum = (!laps.is_empty() && lap_distances.len() == laps.len())
            .then(|| lap_distances.iter().sum::<f64>());
        let record_delta = stats
            .first_distance
            .zip(stats.last_distance)
            .map(|(first, last)| last - first);
        let difference = |other: Option<f64>| {
            session
                .zip(other)
                .map(|(a, b)| (a - b).abs() / a.abs().max(b.abs()).max(f64::MIN_POSITIVE))
        };
        let worst = [difference(lap_sum), difference(record_delta)]
            .into_iter()
            .flatten()
            .fold(None, |m: Option<f64>, d| Some(m.map_or(d, |m| m.max(d))));
        let mismatch = worst.is_some_and(|d| d > DISTANCE_MISMATCH_THRESHOLD);
        let warnings = if mismatch {
            json!([{"code":"SESSION_DISTANCE_MISMATCH","message":"Session distance disagrees with the lap sum or record distance by more than 5%. All values are reported; none is chosen."}])
        } else {
            json!([])
        };
        json!({
            "lapStats": laps,
            "hrZones": {"source":stats.source,"boundariesBpm":stats.edges,"timerRunningSeconds":stats.timer_running,"seconds":stats.zones.value(stats.edges.is_some())["seconds"],"noHeartRateSeconds":stats.zones.no_heart_rate},
            "dataQuality": {"warnings":warnings,"distanceCheck":{"status":if worst.is_none() {"unavailable"} else if mismatch {"mismatch"} else {"ok"},"sessionMeters":session,"lapSumMeters":lap_sum,"recordDeltaMeters":record_delta,"maxRelativeDifference":worst,"threshold":DISTANCE_MISMATCH_THRESHOLD}},
            "fieldTestThreshold": field_test,
            "plannedWorkout": plan,
            "provenance": provenance(),
        })
    }
}

fn coach_samples(
    normalized: &Value,
    analysis: &Value,
    zones: (&'static str, Option<Vec<i64>>),
) -> (Value, Value, Coach) {
    let mut boundaries = analysis_boundaries(analysis);
    for values in [&normalized["laps"], &normalized["timerEvents"]] {
        if let Some(values) = values.as_array() {
            for value in values {
                add_boundaries(&mut boundaries, value);
            }
        }
    }
    let laps = normalized["laps"].as_array().map_or(&[][..], Vec::as_slice);
    let mut coach = Coach::new(boundaries, laps, zones);
    let mut output = Vec::new();
    let mut emit = |value| {
        output.push(value);
        Ok(())
    };
    if let Some(samples) = normalized["samples"].as_array() {
        for sample in samples {
            coach
                .push(sample.clone(), &mut emit)
                .expect("in-memory JSON emission");
        }
    }
    let transformation = coach.finish(&mut emit).expect("in-memory JSON emission");
    (Value::Array(output), transformation, coach)
}

/// Where the builder's bytes go.
enum Destination {
    /// Chunk rows of a stored export.
    Stored { token: String, position: i64 },
    /// Kept whole in the writer's buffer, without samples.
    Memory,
}

struct SnapshotWriter {
    transaction: Rc<RefCell<Transaction<'static, Postgres>>>,
    destination: Destination,
    buffer: Vec<u8>,
    length: u64,
    cancel: watch::Receiver<bool>,
}
impl SnapshotWriter {
    fn new(
        transaction: Transaction<'static, Postgres>,
        destination: Destination,
        cancel: watch::Receiver<bool>,
    ) -> Self {
        Self {
            transaction: Rc::new(RefCell::new(transaction)),
            destination,
            buffer: Vec::with_capacity(CHUNK_BYTES),
            length: 0,
            cancel,
        }
    }
    fn keeps_samples(&self) -> bool {
        matches!(self.destination, Destination::Stored { .. })
    }
}
impl Write for SnapshotWriter {
    fn write(&mut self, mut bytes: &[u8]) -> io::Result<usize> {
        if self.buffer.is_empty() {
            check_creation(&self.cancel)?;
        }
        let total = bytes.len();
        if matches!(self.destination, Destination::Memory) {
            // Cancellation is looked at once per chunk, as between stored chunks.
            if (self.buffer.len() + total) / CHUNK_BYTES > self.buffer.len() / CHUNK_BYTES {
                check_creation(&self.cancel)?;
            }
            self.buffer.extend_from_slice(bytes);
            return Ok(total);
        }
        while !bytes.is_empty() {
            let n = bytes.len().min(CHUNK_BYTES - self.buffer.len());
            self.buffer.extend_from_slice(&bytes[..n]);
            self.length = self
                .length
                .checked_add(n as u64)
                .ok_or_else(|| io_error("export length overflow"))?;
            bytes = &bytes[n..];
            if self.buffer.len() == CHUNK_BYTES {
                self.flush()?;
            }
        }
        Ok(total)
    }
    fn flush(&mut self) -> io::Result<()> {
        check_creation(&self.cancel)?;
        let Destination::Stored { token, position } = &mut self.destination else {
            return Ok(());
        };
        if self.buffer.is_empty() {
            return Ok(());
        }
        let mut transaction = self
            .transaction
            .try_borrow_mut()
            // Hidden: `BorrowMutError` says no more than "busy".
            .map_err(|_busy| io_error("export transaction busy"))?;
        tokio::runtime::Handle::current()
            .block_on(
                sqlx::query(
                    "INSERT INTO runs_export_chunks(token,position,payload) VALUES($1,$2,$3)",
                )
                .bind(token.as_str())
                .bind(*position)
                .bind(self.buffer.as_slice())
                .execute(&mut **transaction),
            )
            // The caller logs this cause, so it carries the database category.
            .map_err(|error| io_error(Cause::from(error).context("export storage failed")))?;
        *position += 1;
        self.buffer.clear();
        Ok(())
    }
}

// Format streamed tokens, not a materialized document. String bytes are copied in spans.
struct PrettyWriter<W> {
    inner: W,
    empty: Vec<bool>,
    quoted: bool,
    escaped: bool,
}
impl<W: Write> PrettyWriter<W> {
    fn new(inner: W) -> Self {
        Self {
            inner,
            empty: Vec::new(),
            quoted: false,
            escaped: false,
        }
    }
    fn newline(&mut self) -> io::Result<()> {
        self.inner.write_all(b"\n")?;
        const SPACES: [u8; 128] = [b' '; 128];
        let mut spaces = self.empty.len() * 2;
        while spaces > 0 {
            let n = spaces.min(SPACES.len());
            self.inner.write_all(&SPACES[..n])?;
            spaces -= n;
        }
        Ok(())
    }
    fn begin(&mut self) -> io::Result<()> {
        if self.empty.last() == Some(&true) {
            self.newline()?;
            *self.empty.last_mut().unwrap() = false;
        }
        Ok(())
    }
}
impl<W: Write> Write for PrettyWriter<W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let mut i = 0;
        while i < bytes.len() {
            if self.quoted {
                let start = i;
                while i < bytes.len() {
                    let byte = bytes[i];
                    i += 1;
                    if self.escaped {
                        self.escaped = false;
                    } else if byte == b'\\' {
                        self.escaped = true;
                    } else if byte == b'"' {
                        self.quoted = false;
                        break;
                    }
                }
                self.inner.write_all(&bytes[start..i])?;
                continue;
            }
            let byte = bytes[i];
            i += 1;
            match byte {
                b' ' | b'\n' | b'\r' | b'\t' => {}
                b'{' | b'[' => {
                    self.begin()?;
                    self.inner.write_all(&[byte])?;
                    self.empty.push(true);
                }
                b'}' | b']' => {
                    let empty = self
                        .empty
                        .pop()
                        .ok_or_else(|| io_error("invalid export JSON"))?;
                    if !empty {
                        self.newline()?;
                    }
                    self.inner.write_all(&[byte])?;
                }
                b',' => {
                    self.inner.write_all(b",")?;
                    self.newline()?;
                }
                b':' => self.inner.write_all(b": ")?,
                b'"' => {
                    self.begin()?;
                    self.inner.write_all(b"\"")?;
                    self.quoted = true;
                }
                _ => {
                    self.begin()?;
                    let start = i - 1;
                    while i < bytes.len()
                        && !matches!(
                            bytes[i],
                            b' ' | b'\n'
                                | b'\r'
                                | b'\t'
                                | b'{'
                                | b'}'
                                | b'['
                                | b']'
                                | b','
                                | b':'
                                | b'"'
                        )
                    {
                        i += 1;
                    }
                    self.inner.write_all(&bytes[start..i])?;
                }
            }
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn encoded<W: Write + ?Sized>(writer: &mut W, value: &Value) -> Result<(), ApiError> {
    serde_json::to_writer(writer, value).or_internal()
}
fn literal<W: Write + ?Sized>(writer: &mut W, bytes: &[u8]) -> Result<(), ApiError> {
    writer.write_all(bytes).or_internal()
}
fn merge_omissions(
    counts: &mut BTreeMap<(String, String), u64>,
    rows: Value,
) -> Result<(), ApiError> {
    let Value::Array(rows) = rows else {
        return Err(failed("omission rows are not an array"));
    };
    for row in rows {
        let key = (
            row["category"].as_str().or_internal()?.to_owned(),
            row["pathPattern"].as_str().or_internal()?.to_owned(),
        );
        *counts.entry(key).or_default() += row["count"].as_u64().or_internal()?;
    }
    Ok(())
}
struct ExportReader {
    inner: RevisionReader,
    cancel: watch::Receiver<bool>,
    until_check: usize,
}
impl Read for ExportReader {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        if self.until_check == 0 {
            check_creation(&self.cancel)?;
            self.until_check = CHUNK_BYTES;
        }
        let count = bytes.len().min(self.until_check);
        let count = self.inner.read(&mut bytes[..count])?;
        self.until_check -= count;
        Ok(count)
    }
}
fn archive_reader(
    transaction: Rc<RefCell<Transaction<'static, Postgres>>>,
    owner: &str,
    revision: &str,
    metadata: &Value,
    cancel: &watch::Receiver<bool>,
) -> Result<ExportReader, ApiError> {
    Ok(ExportReader {
        inner: RevisionReader::new_transaction(
            transaction,
            owner.to_owned(),
            revision.to_owned(),
            "archive",
            &metadata["documents"]["archive"],
        )?,
        cancel: cancel.clone(),
        until_check: 0,
    })
}
fn write_archive<W: Write>(
    writer: &mut W,
    reader: ExportReader,
    document: Document,
    policy: Policy,
    source: Option<&SourceProof>,
) -> Result<Value, ApiError> {
    let projection = RefCell::new(match source {
        Some(source) => Projection::with_source(document, policy, source),
        None => Projection::new(document, policy),
    });
    let result = project_document(
        reader,
        writer,
        &mut |path| projection.borrow_mut().keep(path),
        &mut |path, value| projection.borrow_mut().try_value(path, value),
    );
    if let Some(error) = projection.borrow().error() {
        return Err(error);
    }
    result?;
    projection.into_inner().finish_checked()
}

fn write_snapshot(
    writer: &mut PrettyWriter<SnapshotWriter>,
    owner: &str,
    selection: &Selection,
    request: &ExportRequest,
    generated: &str,
) -> Result<Value, ApiError> {
    let transaction = writer.inner.transaction.clone();
    let cancel = writer.inner.cancel.clone();
    let policy = Policy {
        include_location: request.include_location,
        include_device_identifiers: request.include_device_identifiers,
    };
    let mut omissions = BTreeMap::new();
    let mut transformations = Vec::new();
    literal(writer, b"{\"activities\":[")?;
    for (index, pin) in selection.pins.iter().enumerate() {
        let row = {
            let mut transaction = transaction.try_borrow_mut().or_internal()?;
            tokio::runtime::Handle::current().block_on(sqlx::query("SELECT d.payload::text AS decoded,n.payload::text AS normalized,r.payload::text AS analysis,e.payload::text AS history FROM runs_revisions d,runs_revisions n,runs_revisions r,runs_estimates e WHERE d.id=$1 AND n.id=$2 AND r.id=$3 AND e.id=$4 AND d.owner_id=$5 AND n.owner_id=$5 AND r.owner_id=$5 AND e.owner_id=$5")
                .bind(&pin.decoded).bind(&pin.normalized).bind(&pin.analysis).bind(&pin.estimate).bind(owner).fetch_one(&mut **transaction)).or_internal()?
        };
        let parse = |key| -> Result<Value, ApiError> {
            serde_json::from_str(&row.try_get::<String, _>(key).or_internal()?).or_internal()
        };
        let decoded = parse("decoded")?;
        let normalized = parse("normalized")?;
        let analysis = parse("analysis")?;
        let history = parse("history")?;
        if decoded["schemaVersion"] != "2.0.0"
            || normalized["schemaVersion"] != "2.0.0"
            || !analysis.is_object()
        {
            return Err(invalid_selection());
        }
        if !history.is_object() || history["evidenceCutoff"] != normalized["endTime"] {
            return Err(not_ready());
        }
        let mut source = SourceProof::default();
        visit_document(
            archive_reader(transaction.clone(), owner, &pin.decoded, &decoded, &cancel)?,
            &mut |path, value| {
                if matches!(path, [key] if key == "decoder") {
                    source.decoder(&value)?;
                } else if matches!(path, [root, item] if root == "messages" && item == "*") {
                    source.message(&value)?;
                }
                Ok(Some(value))
            },
        )?;
        source.verify_decoder()?;
        visit_document(
            archive_reader(
                transaction.clone(),
                owner,
                &pin.normalized,
                &normalized,
                &cancel,
            )?,
            &mut |path, value| {
                if matches!(path, [root, item] if root == "samples" && item == "*") {
                    source.observe_sample(&value)?;
                }
                Ok(Some(value))
            },
        )?;
        let (mut safe, removed) = privacy::project(
            &json!({"id":pin.id,"analysis":analysis,"historicalThresholds":history}),
            policy,
        )?;
        merge_omissions(&mut omissions, removed)?;
        safe["historicalThresholds"] =
            super::thresholds::export_projection(&safe["historicalThresholds"]);
        if !safe["analysis"]["thresholds"].is_null() {
            safe["analysis"]["thresholds"] =
                super::thresholds::export_projection(&safe["analysis"]["thresholds"]);
        }
        let shoes = resolve_shoes(
            &selection.shoes[index],
            normalized["summary"]["distanceMeters"].as_f64(),
        );
        if index > 0 {
            literal(writer, b",")?;
        }
        if request.mode == ExportMode::Full {
            literal(writer, b"{\"analysis\":")?;
            encoded(writer, &safe["analysis"])?;
            literal(writer, b",\"decoded\":")?;
            let removed = write_archive(
                writer,
                archive_reader(transaction.clone(), owner, &pin.decoded, &decoded, &cancel)?,
                Document::Decoded,
                policy,
                None,
            )?;
            merge_omissions(&mut omissions, removed)?;
            literal(writer, b",\"historicalThresholds\":")?;
            encoded(writer, &safe["historicalThresholds"])?;
            literal(writer, b",\"id\":")?;
            encoded(writer, &json!(pin.id))?;
            literal(writer, b",\"normalized\":")?;
            let removed = write_archive(
                writer,
                archive_reader(
                    transaction.clone(),
                    owner,
                    &pin.normalized,
                    &normalized,
                    &cancel,
                )?,
                Document::Normalized,
                policy,
                Some(&source),
            )?;
            merge_omissions(&mut omissions, removed)?;
            literal(writer, b",\"runType\":")?;
            encoded(writer, &selection.run_types[index])?;
            literal(writer, b",\"shoes\":")?;
            encoded(writer, &shoes)?;
            literal(writer, b"}")?;
        } else {
            let context = &selection.contexts[index];
            let transformation = write_coach(
                writer,
                owner,
                pin,
                CoachInput {
                    normalized: &normalized,
                    safe: &safe,
                    zones: hr_zones::edges(&context.zone_choice, &analysis),
                    plan: &context.plan,
                    field_test: &context.field_test,
                    shoes: &shoes,
                    run_type: &selection.run_types[index],
                },
                &mut omissions,
                Projection::with_source(Document::Normalized, policy, &source),
            )?;
            transformations.push(json!({"activityId":pin.id,"transformation":transformation}));
        }
    }
    let omissions=Value::Array(omissions.into_iter().map(|((category,path),count)|json!({"category":category,"pathPattern":path,"count":count,"reason":"Field omitted by the export schema and consent policy."})).collect());
    literal(writer, b"],\"generatedAt\":")?;
    encoded(writer, &json!(generated))?;
    literal(writer, b",\"mode\":")?;
    encoded(writer, &json!(request.mode))?;
    literal(writer, b",\"privacy\":")?;
    encoded(
        writer,
        &json!({"includeLocation":policy.include_location,"includeDeviceIdentifiers":policy.include_device_identifiers}),
    )?;
    literal(writer, b",\"privacyOmissions\":")?;
    encoded(writer, &omissions)?;
    literal(writer, b",\"schemaVersion\":")?;
    encoded(
        writer,
        &json!(if request.mode == ExportMode::Coach {
            COACH_FORMAT_VERSION
        } else {
            "2.0.0"
        }),
    )?;
    literal(writer, b",\"selection\":")?;
    encoded(writer, &json!(request.activity_ids))?;
    literal(writer, b",\"transformations\":")?;
    encoded(writer, &Value::Array(transformations))?;
    literal(writer, b"}")?;
    Ok(omissions)
}

/// Per-activity documents and derived context a coach export reads.
struct CoachInput<'a> {
    normalized: &'a Value,
    safe: &'a Value,
    zones: (&'static str, Option<Vec<i64>>),
    plan: &'a Value,
    field_test: &'a Value,
    shoes: &'a Value,
    run_type: &'a Value,
}

fn write_coach(
    writer: &mut PrettyWriter<SnapshotWriter>,
    owner: &str,
    pin: &Pin,
    input: CoachInput<'_>,
    omissions: &mut BTreeMap<(String, String), u64>,
    mut projection: Projection<'_>,
) -> Result<Value, ApiError> {
    let CoachInput {
        normalized,
        safe,
        zones,
        plan,
        field_test,
        shoes,
        run_type,
    } = input;
    let root = projection
        .try_value(
            &[],
            json!({"endTime":normalized["endTime"],"startTime":normalized["startTime"],"subtype":normalized["subtype"],"summary":normalized["summary"]}),
        )?
        .or_internal()?;
    literal(writer, b"{\"endTime\":")?;
    encoded(writer, &root["endTime"])?;
    literal(writer, b",\"id\":")?;
    encoded(writer, &json!(pin.id))?;
    literal(writer, b",\"laps\":[")?;
    let mut boundaries = analysis_boundaries(&safe["analysis"]);
    let mut first = true;
    let mut laps = Vec::new();
    let result = project_document(
        archive_reader(
            writer.inner.transaction.clone(),
            owner,
            &pin.normalized,
            normalized,
            &writer.inner.cancel,
        )?,
        &mut io::sink(),
        &mut |path| {
            path.first()
                .is_some_and(|key| matches!(key.as_str(), "laps" | "timerEvents"))
        },
        &mut |path, value| {
            if path.last().is_some_and(|key| key == "*") {
                if let Some(value) = projection.try_value(path, value)? {
                    add_boundaries(&mut boundaries, &value);
                    if path[0] == "laps" {
                        laps.push(value.clone());
                        if !first {
                            literal(writer, b",")?;
                        }
                        first = false;
                        encoded(writer, &value)?;
                    }
                }
                Ok(None)
            } else {
                Ok(Some(value))
            }
        },
    );
    if let Some(error) = projection.error() {
        return Err(error);
    }
    result?;
    literal(writer, b"],\"quality\":")?;
    encoded(writer, &safe["analysis"]["quality"])?;
    // An in-memory document has no `samples`; they still run through `Coach` for the statistics.
    let keeps_samples = writer.inner.keeps_samples();
    if keeps_samples {
        literal(writer, b",\"samples\":[")?;
    }
    let mut coach = Coach::new(boundaries, &laps, zones);
    let mut first = true;
    let reader = archive_reader(
        writer.inner.transaction.clone(),
        owner,
        &pin.normalized,
        normalized,
        &writer.inner.cancel,
    )?;
    let mut emit = |value| {
        if !keeps_samples {
            return Ok(());
        }
        if !first {
            literal(writer, b",")?;
        }
        first = false;
        encoded(writer, &value)
    };
    let result = project_document(
        reader,
        &mut io::sink(),
        &mut |path| path.first().is_some_and(|key| key == "samples"),
        &mut |path, value| {
            if path.last().is_some_and(|key| key == "*") {
                if let Some(value) = projection.try_value(path, value)? {
                    coach.push(value, &mut emit)?;
                }
                Ok(None)
            } else {
                Ok(Some(value))
            }
        },
    );
    if let Some(error) = projection.error() {
        return Err(error);
    }
    result?;
    let transformation = coach.finish(&mut emit)?;
    merge_omissions(omissions, projection.finish_checked()?)?;
    let extras = coach.extras(&root["summary"], field_test, plan);
    if keeps_samples {
        literal(writer, b"]")?;
    }
    for (key, value) in extras.as_object().or_internal()? {
        literal(writer, b",")?;
        encoded(writer, &json!(key))?;
        literal(writer, b":")?;
        encoded(writer, value)?;
    }
    literal(writer, b",\"runType\":")?;
    encoded(writer, run_type)?;
    literal(writer, b",\"segments\":")?;
    encoded(writer, &safe["analysis"]["segments"])?;
    literal(writer, b",\"shoes\":")?;
    encoded(writer, shoes)?;
    literal(writer, b",\"startTime\":")?;
    encoded(writer, &root["startTime"])?;
    literal(writer, b",\"subtype\":")?;
    encoded(writer, &root["subtype"])?;
    literal(writer, b",\"summary\":")?;
    encoded(writer, &root["summary"])?;
    literal(writer, b",\"transformations\":")?;
    let mut values = safe["analysis"]["transformations"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    values.extend([transformation.clone(), coach_definitions()]);
    encoded(writer, &Value::Array(values))?;
    literal(writer, b"}")?;
    Ok(transformation)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logged_causes_carry_no_error_text() {
        let secret = "runner@example.com";
        let json = serde_json::from_str::<u64>(&format!("\"{secret}\"")).unwrap_err();
        assert!(json.to_string().contains(secret));
        assert_eq!(
            Cause::from(json).to_string(),
            "json: Data at line 1 column 20"
        );
        assert!(
            !Cause::from(io::Error::other(secret))
                .to_string()
                .contains(secret)
        );
        // A literal reason survives the trip through `serde_json` and `io::Error`.
        struct Failing;
        impl Write for Failing {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                Err(io_error("export length overflow"))
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let error = serde_json::to_writer(Failing, &1).unwrap_err();
        assert_eq!(Cause::from(error).to_string(), "export length overflow");
    }

    /// 120 s at 1 Hz: easy 3 m/s at 140 bpm, an 18 s stride (40..58) at 5 m/s, HR 150 in lap two.
    fn synthetic() -> Value {
        let stride = |t: usize| (40..58).contains(&t);
        let samples: Vec<Value> = (0..120usize)
            .map(|t| {
                let speed = if stride(t) { 5.0 } else { 3.0 };
                json!({"elapsedSeconds":t as f64,"timerRunning":true,"speedMps":speed,"paceSecondsPerKm":1000.0 / speed,
                    "heartRateBpm":if t >= 60 { 150.0 } else if stride(t) { 160.0 } else { 140.0 },
                    "powerWatts":if stride(t) { 400.0 } else { 200.0 },"distanceMeters":t as f64 * 3.0})
            })
            .collect();
        json!({"samples":samples,"timerEvents":[],"summary":{"distanceMeters":357.0},
            "laps":[{"index":0,"startElapsedSeconds":0.0,"endElapsedSeconds":60.0,"summary":{"distanceMeters":180.0,"timerTimeSeconds":60.0}},
                    {"index":1,"startElapsedSeconds":60.0,"endElapsedSeconds":120.0,"summary":{"distanceMeters":177.0,"timerTimeSeconds":60.0}}]})
    }

    fn run(
        normalized: &Value,
        edges: (&'static str, Option<Vec<i64>>),
        plan: &Value,
    ) -> (Value, Value) {
        let (samples, _, coach) = coach_samples(normalized, &json!({}), edges);
        let extras = coach.extras(
            &normalized["summary"],
            &json!({"current":null,"zoneEdgesBpm":null}),
            plan,
        );
        (samples, extras)
    }

    #[test]
    fn sample_window_keeps_records_nulls_and_marks_pauses_and_gaps() {
        let mut normalized = synthetic();
        // A paused stretch (timer stopped, heart rate not recorded) and a recording gap.
        let samples = normalized["samples"].as_array_mut().unwrap();
        for sample in &mut samples[20..30] {
            sample["timerRunning"] = json!(false);
            sample.as_object_mut().unwrap().remove("heartRateBpm");
        }
        samples.drain(80..90);
        let analysis = json!({"quality":{
            "gaps":[{"startElapsedSeconds":79.0,"endElapsedSeconds":90.0,"reason":"sampleGap"}],
            "timerPauseIntervals":[{"startElapsedSeconds":20.0,"endElapsedSeconds":30.0}]}});
        let all = ["heartRateBpm", "paceSecondsPerKm"];
        let one = sample_window(&normalized, &analysis, (15.0, 95.0), 1, &all).unwrap();
        let rows = one["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 70);
        let paused = &rows[5];
        assert_eq!(paused["elapsedSeconds"], 20.0);
        assert_eq!(
            (&paused["timerRunning"], &paused["heartRateBpm"]),
            (&json!(false), &Value::Null)
        );
        assert_eq!(rows[0]["heartRateBpm"], 140.0);
        let kinds: Vec<_> = one["interruptions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds, ["gap", "timerPause"]);
        let none = sample_window(&normalized, &analysis, (40.0, 50.0), 1, &all).unwrap();
        assert_eq!(none["interruptions"], json!([]));

        let ten = sample_window(&normalized, &analysis, (0.0, 119.0), 10, &all).unwrap();
        let first = &ten["rows"][0];
        assert_eq!(first["startElapsedSeconds"], 0.0);
        assert_eq!(first["min"]["heartRateBpm"], 140.0);
        assert!(first["max"]["paceSecondsPerKm"].is_number());
    }

    #[test]
    fn sample_window_over_cap_names_the_allowed_span() {
        for (resolution, span) in [(1u32, 1200.0), (5, 6000.0), (30, 36000.0)] {
            let error = sample_window(
                &synthetic(),
                &json!({}),
                (0.0, span + 1.0),
                resolution,
                &["powerWatts"],
            )
            .unwrap_err();
            assert!(error.contains(&format!("{span} s")), "{error}");
            assert!(
                sample_window(
                    &synthetic(),
                    &json!({}),
                    (0.0, span),
                    resolution,
                    &["powerWatts"]
                )
                .is_ok()
            );
        }
    }

    #[test]
    fn sample_window_serves_exactly_the_stated_span_at_one_second() {
        let samples: Vec<Value> = (0..1300)
            .map(|t| json!({"elapsedSeconds":t as f64,"timerRunning":true,"powerWatts":200.0}))
            .collect();
        let normalized = json!({"samples":samples,"timerEvents":[],"laps":[]});
        let window =
            sample_window(&normalized, &json!({}), (10.0, 1210.0), 1, &["powerWatts"]).unwrap();
        assert_eq!(window["rows"].as_array().unwrap().len(), SAMPLE_ROW_CAP);
        assert!(
            sample_window(&normalized, &json!({}), (10.0, 1211.0), 1, &["powerWatts"]).is_err()
        );
    }

    #[test]
    fn stride_inside_a_30s_interval_is_visible_in_max_pace_and_power() {
        let (samples, _) = run(&synthetic(), ("unknown", None), &Value::Null);
        let interval = samples
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["startElapsedSeconds"] == 30.0)
            .unwrap();
        assert_eq!(
            interval["extremes"]["powerWatts"],
            json!({"min":200.0,"max":400.0})
        );
        assert_eq!(interval["extremes"]["paceSecondsPerKm"]["min"], 200.0);
        assert_eq!(
            interval["extremes"]["heartRateBpm"],
            json!({"min":140.0,"max":160.0})
        );
        assert!(
            interval["powerWatts"].as_f64().unwrap() < 400.0,
            "the mean alone hides the stride"
        );
    }

    #[test]
    fn lap_stats_equal_values_recomputed_from_records() {
        let (_, extras) = run(&synthetic(), ("unknown", None), &Value::Null);
        let stride = |t: usize| (40..58).contains(&t);
        for (lap, range) in extras["lapStats"]
            .as_array()
            .unwrap()
            .iter()
            .zip([0..60usize, 60..120])
        {
            // Each record holds until the next one; the last record has no duration.
            let held: Vec<(f64, f64)> = range
                .filter(|t| t + 1 < 120)
                .map(|t| {
                    (
                        if t >= 60 {
                            150.0
                        } else if stride(t) {
                            160.0
                        } else {
                            140.0
                        },
                        if stride(t) { 5.0 } else { 3.0 },
                    )
                })
                .collect();
            let n = held.len() as f64;
            let (hr, speed) = (
                held.iter().map(|h| h.0).sum::<f64>() / n,
                held.iter().map(|h| h.1).sum::<f64>() / n,
            );
            assert!((lap["averageHeartRateBpm"].as_f64().unwrap() - hr).abs() < 1e-9);
            assert!(
                (lap["averagePaceSecondsPerKm"].as_f64().unwrap() - 1000.0 / speed).abs() < 1e-9
            );
            assert_eq!(
                lap["maxHeartRateBpm"].as_f64(),
                held.iter().map(|h| h.0).reduce(f64::max)
            );
            assert_eq!(lap["recordTimerRunningSeconds"].as_f64(), Some(n));
            assert_eq!(lap["timerTimeSeconds"], 60.0);
        }
        assert_eq!(extras["lapStats"][0]["distanceMeters"], 180.0);
        // Lap two is flat 150 bpm / 3 m/s, so no decoupling; lap one gains speed and HR in its second half.
        assert_eq!(extras["lapStats"][1]["hrDrift"]["decouplingPercent"], 0.0);
        assert!(
            extras["lapStats"][0]["hrDrift"]["heartRateChangeBpm"]
                .as_f64()
                .unwrap()
                > 0.0
        );
    }

    #[test]
    fn zone_seconds_sum_to_timer_running_time_with_source() {
        let (_, extras) = run(
            &synthetic(),
            ("device", Some(vec![120, 145, 160])),
            &Value::Null,
        );
        let zones = &extras["hrZones"];
        assert_eq!(zones["source"], "device");
        // 140 bpm 42 s, 150 bpm 59 s, stride 160 bpm 18 s.
        assert_eq!(zones["seconds"], json!([0.0, 42.0, 59.0, 18.0]));
        let total: f64 = zones["seconds"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_f64().unwrap())
            .sum::<f64>()
            + zones["noHeartRateSeconds"].as_f64().unwrap();
        assert!((total - zones["timerRunningSeconds"].as_f64().unwrap()).abs() < 1.0);
        assert!((zones["timerRunningSeconds"].as_f64().unwrap() - 119.0).abs() < 1.0);
        let lap_total: f64 = extras["lapStats"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|l| l["hrZones"]["seconds"].as_array().unwrap().clone())
            .map(|v| v.as_f64().unwrap())
            .sum();
        assert_eq!(lap_total, total);
    }

    #[test]
    fn unknown_zones_invent_no_numbers_and_plan_provenance_and_lt_are_attached() {
        let plan = json!({"title":"Strides","kind":"Run"});
        let (_, extras) = run(&synthetic(), ("unknown", None), &plan);
        assert!(extras["hrZones"]["seconds"].is_null());
        assert_eq!(extras["plannedWorkout"], plan);
        assert_eq!(extras["provenance"]["plannedWorkout"], "Planned");
        assert_eq!(
            extras["provenance"]["lapStats[].distanceMeters"],
            "Recorded Metric"
        );
        assert_eq!(
            extras["provenance"]["lapStats[].timerTimeSeconds"],
            "Recorded Metric"
        );
        assert_eq!(extras["provenance"]["lapStats"], "Derived Analysis");
        for key in [
            "samples",
            "lapStats",
            "hrZones",
            "plannedWorkout",
            "dataQuality",
            "laps",
            "summary",
        ] {
            assert!(
                extras["provenance"][key].is_string(),
                "missing provenance {key}"
            );
        }
        assert!(extras["fieldTestThreshold"]["current"].is_null());
        assert!(extras.get("ltStatus").is_none());
    }

    #[test]
    fn session_distance_mismatch_warns_and_reports_every_value() {
        let mut normalized = synthetic();
        normalized["summary"]["distanceMeters"] = json!(2790.0);
        normalized["laps"][0]["summary"]["distanceMeters"] = json!(2581.0);
        normalized["laps"][1]["summary"]["distanceMeters"] = json!(2581.0);
        let (_, extras) = run(&normalized, ("unknown", None), &Value::Null);
        let check = &extras["dataQuality"]["distanceCheck"];
        assert_eq!(check["status"], "mismatch");
        assert_eq!(
            (
                check["sessionMeters"].as_f64(),
                check["lapSumMeters"].as_f64()
            ),
            (Some(2790.0), Some(5162.0))
        );
        assert_eq!(check["recordDeltaMeters"], 357.0);
        assert_eq!(
            extras["dataQuality"]["warnings"][0]["code"],
            "SESSION_DISTANCE_MISMATCH"
        );
        let (_, ok) = run(&synthetic(), ("unknown", None), &Value::Null);
        assert_eq!(ok["dataQuality"]["distanceCheck"]["status"], "ok");
        assert!(ok["dataQuality"]["warnings"].as_array().unwrap().is_empty());
    }
}
