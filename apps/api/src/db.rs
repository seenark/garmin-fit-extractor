use crate::{
    auth::hash_token,
    model::{ApiErrorDetail, ExtractionPage, ExtractionStatus, ExtractionSummary},
};
use sqlx::{
    PgPool, Row,
    postgres::{PgConnectOptions, PgPoolOptions, PgRow},
};
use std::str::FromStr;
use time::{OffsetDateTime, format_description::FormatItem, macros::format_description};
use uuid::Uuid;
const CREATED_AT_FORMAT: &[FormatItem<'static>] =
    format_description!("[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z");
pub struct NewSuccess {
    pub user_id: Uuid,
    pub file_name: String,
    pub file_size_bytes: u64,
    pub activity_type: Option<String>,
    pub activity_date: Option<String>,
    pub normalized_json: String,
    pub raw_json: String,
}
pub struct NewFailure {
    pub user_id: Uuid,
    pub file_name: String,
    pub file_size_bytes: u64,
    pub error_code: String,
    pub error_message: String,
}
#[derive(Copy, Clone)]
pub enum HistoryOrder {
    Asc,
    Desc,
}
pub struct StoredExtraction {
    pub summary: ExtractionSummary,
    pub normalized_json: Option<String>,
    pub raw_json: Option<String>,
}
#[derive(Clone, Debug)]
pub struct OAuthClient {
    pub client_id: String,
    pub client_name: String,
    pub redirect_uris: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct OAuthLoginRequest {
    pub client_id: String,
    pub redirect_uri: String,
    pub state: String,
    pub scope: String,
    pub code_challenge: String,
    pub resource: String,
}

/// What an authorization code, access token and refresh token each carry.
#[derive(Clone, Debug)]
pub struct OAuthGrant {
    pub client_id: String,
    pub user_id: Uuid,
    /// Space-separated scopes.
    pub scope: String,
    /// Canonical MCP resource the token is bound to (RFC 8707).
    pub resource: String,
}

#[derive(Clone, Debug)]
pub struct OAuthAuthorizationCode {
    pub grant: OAuthGrant,
    pub redirect_uri: String,
    pub code_challenge: String,
}
pub async fn connect(database_url: &str) -> Result<PgPool, sqlx::Error> {
    let options = PgConnectOptions::from_str(database_url)?;
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    crate::runs::legacy::backfill(&pool).await?;
    Ok(pool)
}
pub async fn insert_success(
    pool: &PgPool,
    value: NewSuccess,
) -> Result<ExtractionSummary, sqlx::Error> {
    let NewSuccess {
        user_id,
        file_name,
        file_size_bytes,
        activity_type,
        activity_date,
        normalized_json,
        raw_json,
    } = value;
    let summary = ExtractionSummary {
        id: Uuid::now_v7(),
        file_name,
        file_size_bytes,
        status: ExtractionStatus::Succeeded,
        activity_type,
        activity_date,
        error: None,
        created_at: created_at_now(),
    };
    let mut transaction = pool.begin().await?;
    sqlx::query("INSERT INTO extractions (id,user_id,file_name,file_size_bytes,status,activity_type,activity_date,normalized_json,raw_json,error_code,error_message,created_at) VALUES ($1,$2,$3,$4, 'succeeded',$5,$6,$7,$8,NULL,NULL,$9)")
        .bind(summary.id.to_string())
        .bind(user_id.to_string())
        .bind(&summary.file_name)
        .bind(as_database_size(summary.file_size_bytes)?)
        .bind(&summary.activity_type)
        .bind(&summary.activity_date)
        .bind(&normalized_json)
        .bind(&raw_json)
        .bind(&summary.created_at)
        .execute(&mut *transaction)
        .await?;
    crate::runs::legacy::insert_projection(
        &mut transaction,
        &summary.id.to_string(),
        &user_id.to_string(),
        summary.activity_date.as_deref(),
        Some(&normalized_json),
        true,
        None,
    )
    .await?;
    transaction.commit().await?;
    Ok(summary)
}
pub async fn insert_failure(
    pool: &PgPool,
    value: NewFailure,
) -> Result<ExtractionSummary, sqlx::Error> {
    let mut summary = ExtractionSummary {
        id: Uuid::now_v7(),
        file_name: value.file_name,
        file_size_bytes: value.file_size_bytes,
        status: ExtractionStatus::Failed,
        activity_type: None,
        activity_date: None,
        error: Some(ApiErrorDetail {
            code: value.error_code,
            message: value.error_message,
            file_name: None,
            status: None,
        }),
        created_at: created_at_now(),
    };
    let e = summary.error.as_ref().unwrap();
    let mut transaction = pool.begin().await?;
    sqlx::query("INSERT INTO extractions (id,user_id,file_name,file_size_bytes,status,activity_type,activity_date,normalized_json,raw_json,error_code,error_message,created_at) VALUES ($1,$2,$3,$4,'failed',NULL,NULL,NULL,NULL,$5,$6,$7)").bind(summary.id.to_string()).bind(value.user_id.to_string()).bind(&summary.file_name).bind(as_database_size(summary.file_size_bytes)?).bind(&e.code).bind(&e.message).bind(&summary.created_at).execute(&mut *transaction).await?;
    crate::runs::legacy::insert_projection(
        &mut transaction,
        &summary.id.to_string(),
        &value.user_id.to_string(),
        None,
        None,
        false,
        Some(&e.code),
    )
    .await?;
    transaction.commit().await?;
    summary.error.as_mut().unwrap().file_name = Some(summary.file_name.clone());
    Ok(summary)
}
pub async fn list(
    pool: &PgPool,
    user_id: Uuid,
    limit: u32,
    offset: u32,
    order: HistoryOrder,
) -> Result<ExtractionPage, sqlx::Error> {
    let user_id = user_id.to_string();
    let total = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM extractions WHERE user_id = $1")
        .bind(&user_id)
        .fetch_one(pool)
        .await?;

    let rows = match order {
        HistoryOrder::Asc => {
            sqlx::query(
                "SELECT id, file_name, file_size_bytes, status, activity_type, activity_date,
                        error_code, error_message, created_at
                 FROM extractions
                 WHERE user_id = $1
                 ORDER BY activity_date IS NULL ASC, activity_date ASC, created_at DESC, id DESC
                 LIMIT $2 OFFSET $3",
            )
            .bind(&user_id)
            .bind(i64::from(limit))
            .bind(i64::from(offset))
            .fetch_all(pool)
            .await?
        }
        HistoryOrder::Desc => {
            sqlx::query(
                "SELECT id, file_name, file_size_bytes, status, activity_type, activity_date,
                        error_code, error_message, created_at
                 FROM extractions
                 WHERE user_id = $1
                 ORDER BY activity_date IS NULL ASC, activity_date DESC, created_at DESC, id DESC
                 LIMIT $2 OFFSET $3",
            )
            .bind(&user_id)
            .bind(i64::from(limit))
            .bind(i64::from(offset))
            .fetch_all(pool)
            .await?
        }
    };

    Ok(ExtractionPage {
        items: rows
            .iter()
            .map(summary_from_row)
            .collect::<Result<Vec<_>, _>>()?,
        total: nonnegative_u64(total, "total")?,
        limit,
        offset,
    })
}
pub async fn get_stored(
    pool: &PgPool,
    user_id: Uuid,
    id: Uuid,
) -> Result<Option<StoredExtraction>, sqlx::Error> {
    sqlx::query("SELECT id,file_name,file_size_bytes,status,activity_type,activity_date,normalized_json,raw_json,error_code,error_message,created_at FROM extractions WHERE user_id=$1 AND id=$2").bind(user_id.to_string()).bind(id.to_string()).fetch_optional(pool).await?.map(stored_from_row).transpose()
}
pub async fn delete_one(pool: &PgPool, user_id: Uuid, id: Uuid) -> Result<bool, sqlx::Error> {
    let mut transaction = pool.begin().await?;
    let deleted = sqlx::query("DELETE FROM extractions WHERE user_id=$1 AND id=$2")
        .bind(user_id.to_string())
        .bind(id.to_string())
        .execute(&mut *transaction)
        .await?
        .rows_affected()
        == 1;
    transaction.commit().await?;
    Ok(deleted)
}
pub async fn delete_all(pool: &PgPool, user_id: Uuid) -> Result<u64, sqlx::Error> {
    let mut transaction = pool.begin().await?;
    let deleted = sqlx::query("DELETE FROM extractions WHERE user_id=$1")
        .bind(user_id.to_string())
        .execute(&mut *transaction)
        .await?
        .rows_affected();
    transaction.commit().await?;
    Ok(deleted)
}
fn summary_from_row(row: &PgRow) -> Result<ExtractionSummary, sqlx::Error> {
    let id: String = row.try_get("id")?;
    let status: String = row.try_get("status")?;
    let file_name: String = row.try_get("file_name")?;
    let ec: Option<String> = row.try_get("error_code")?;
    let em: Option<String> = row.try_get("error_message")?;
    let error = match (ec, em) {
        (None, None) => None,
        (Some(code), Some(message)) => Some(ApiErrorDetail {
            code,
            message,
            file_name: Some(file_name.clone()),
            status: None,
        }),
        _ => return Err(protocol_error("extraction error columns are inconsistent")),
    };
    Ok(ExtractionSummary {
        id: Uuid::parse_str(&id).map_err(|_| protocol_error("stored extraction id is invalid"))?,
        file_name,
        file_size_bytes: nonnegative_u64(row.try_get("file_size_bytes")?, "file_size_bytes")?,
        status: status_from_database(&status)?,
        activity_type: row.try_get("activity_type")?,
        activity_date: row.try_get("activity_date")?,
        error,
        created_at: row.try_get("created_at")?,
    })
}
fn stored_from_row(row: PgRow) -> Result<StoredExtraction, sqlx::Error> {
    Ok(StoredExtraction {
        summary: summary_from_row(&row)?,
        normalized_json: row.try_get("normalized_json")?,
        raw_json: row.try_get("raw_json")?,
    })
}
pub fn created_at_now() -> String {
    OffsetDateTime::now_utc()
        .format(CREATED_AT_FORMAT)
        .expect("fixed timestamp format is valid")
}
fn as_database_size(size: u64) -> Result<i64, sqlx::Error> {
    i64::try_from(size).map_err(|_| protocol_error("file size exceeds PostgreSQL integer range"))
}
fn nonnegative_u64(value: i64, name: &str) -> Result<u64, sqlx::Error> {
    u64::try_from(value).map_err(|_| protocol_error(&format!("{name} is negative")))
}
fn status_from_database(value: &str) -> Result<ExtractionStatus, sqlx::Error> {
    match value {
        "succeeded" => Ok(ExtractionStatus::Succeeded),
        "failed" => Ok(ExtractionStatus::Failed),
        _ => Err(protocol_error("stored extraction status is invalid")),
    }
}
fn protocol_error(message: &str) -> sqlx::Error {
    sqlx::Error::Protocol(message.to_owned())
}
pub async fn insert_oauth_client(
    pool: &PgPool,
    client_id: &str,
    client_name: &str,
    redirect_uris: &[String],
    max_unclaimed_per_hour: i64,
) -> Result<bool, sqlx::Error> {
    // Claude registers a fresh client on every connection; drop old ones nothing refers to.
    sqlx::query(
        "DELETE FROM oauth_clients c
         WHERE c.created_at < $1
           AND NOT EXISTS (SELECT 1 FROM oauth_refresh_tokens r WHERE r.client_id = c.client_id)",
    )
    .bind(timestamp_after(-24 * 60 * 60))
    .execute(pool)
    .await?;
    // Returns false when too many clients with no refresh token were created in the last hour.
    let inserted = sqlx::query(
        "INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at)
         SELECT $1, $2, $3, $4
         WHERE (SELECT COUNT(*) FROM oauth_clients c
                WHERE c.created_at > $5
                  AND NOT EXISTS (SELECT 1 FROM oauth_refresh_tokens r WHERE r.client_id = c.client_id))
               < $6",
    )
    .bind(client_id)
    .bind(client_name)
    .bind(redirect_uris)
    .bind(timestamp_now())
    .bind(timestamp_after(-60 * 60))
    .bind(max_unclaimed_per_hour)
    .execute(pool)
    .await?;
    Ok(inserted.rows_affected() == 1)
}

pub async fn find_oauth_client(
    pool: &PgPool,
    client_id: &str,
) -> Result<Option<OAuthClient>, sqlx::Error> {
    sqlx::query_as::<_, (String, String, Vec<String>)>(
        "SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = $1",
    )
    .bind(client_id)
    .fetch_optional(pool)
    .await
    .map(|row| {
        row.map(|(client_id, client_name, redirect_uris)| OAuthClient {
            client_id,
            client_name,
            redirect_uris,
        })
    })
}

pub async fn insert_oauth_login_request(
    pool: &PgPool,
    request_token: &str,
    request: &OAuthLoginRequest,
    created_at: &str,
    expires_at: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO oauth_login_requests
            (request_hash, client_id, redirect_uri, state, scope, code_challenge, resource, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(hash_token(request_token))
    .bind(&request.client_id)
    .bind(&request.redirect_uri)
    .bind(&request.state)
    .bind(&request.scope)
    .bind(&request.code_challenge)
    .bind(&request.resource)
    .bind(created_at)
    .bind(expires_at)
    .execute(pool)
    .await?;
    Ok(())
}

const LOGIN_REQUEST_COLUMNS: &str =
    "client_id, redirect_uri, state, scope, code_challenge, resource";

type LoginRequestRow = (String, String, String, String, String, String);

fn login_request(
    (client_id, redirect_uri, state, scope, code_challenge, resource): LoginRequestRow,
) -> OAuthLoginRequest {
    OAuthLoginRequest {
        client_id,
        redirect_uri,
        state,
        scope,
        code_challenge,
        resource,
    }
}

/// Reads a pending request without consuming it: the consent page shows it before approval.
pub async fn find_oauth_login_request(
    pool: &PgPool,
    request_token: &str,
) -> Result<Option<OAuthLoginRequest>, sqlx::Error> {
    delete_expired_oauth_records(pool).await?;
    sqlx::query_as::<_, LoginRequestRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {LOGIN_REQUEST_COLUMNS} FROM oauth_login_requests WHERE request_hash = $1"
    )))
    .bind(hash_token(request_token))
    .fetch_optional(pool)
    .await
    .map(|row| row.map(login_request))
}

pub async fn consume_oauth_login_request(
    pool: &PgPool,
    request_token: &str,
) -> Result<Option<OAuthLoginRequest>, sqlx::Error> {
    delete_expired_oauth_records(pool).await?;
    sqlx::query_as::<_, LoginRequestRow>(sqlx::AssertSqlSafe(format!(
        "DELETE FROM oauth_login_requests
         WHERE request_hash = $1 AND expires_at > $2
         RETURNING {LOGIN_REQUEST_COLUMNS}"
    )))
    .bind(hash_token(request_token))
    .bind(timestamp_now())
    .fetch_optional(pool)
    .await
    .map(|row| row.map(login_request))
}

pub async fn insert_authorization_code(
    pool: &PgPool,
    code: &str,
    issued: &OAuthAuthorizationCode,
    created_at: &str,
    expires_at: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO oauth_authorization_codes
            (code_hash, client_id, redirect_uri, user_id, scope, code_challenge, resource, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(hash_token(code))
    .bind(&issued.grant.client_id)
    .bind(&issued.redirect_uri)
    .bind(issued.grant.user_id.to_string())
    .bind(&issued.grant.scope)
    .bind(&issued.code_challenge)
    .bind(&issued.grant.resource)
    .bind(created_at)
    .bind(expires_at)
    .execute(pool)
    .await?;
    Ok(())
}

/// Single-use: the code is deleted even when the caller later rejects the PKCE verifier.
pub async fn consume_authorization_code(
    pool: &PgPool,
    code: &str,
    client_id: &str,
    redirect_uri: &str,
) -> Result<Option<OAuthAuthorizationCode>, sqlx::Error> {
    delete_expired_oauth_records(pool).await?;
    sqlx::query_as::<_, (String, String, String, String)>(
        "DELETE FROM oauth_authorization_codes
         WHERE code_hash = $1
           AND client_id = $2
           AND redirect_uri = $3
           AND expires_at > $4
           AND user_id IN (SELECT id FROM users WHERE status = 'Approved')
         RETURNING user_id, scope, code_challenge, resource",
    )
    .bind(hash_token(code))
    .bind(client_id)
    .bind(redirect_uri)
    .bind(timestamp_now())
    .fetch_optional(pool)
    .await?
    .map(|(user_id, scope, code_challenge, resource)| {
        Ok(OAuthAuthorizationCode {
            grant: OAuthGrant {
                client_id: client_id.to_owned(),
                user_id: parse_uuid(&user_id, "authorization code user id")?,
                scope,
                resource,
            },
            redirect_uri: redirect_uri.to_owned(),
            code_challenge,
        })
    })
    .transpose()
}

pub async fn insert_token_pair(
    pool: &PgPool,
    access_token: &str,
    refresh_token: &str,
    grant: &OAuthGrant,
    created_at: &str,
    access_expires_at: &str,
    refresh_expires_at: &str,
) -> Result<(), sqlx::Error> {
    let mut transaction = pool.begin().await?;
    insert_token_pair_in_transaction(
        &mut transaction,
        access_token,
        refresh_token,
        grant,
        created_at,
        access_expires_at,
        refresh_expires_at,
    )
    .await?;
    transaction.commit().await?;
    Ok(())
}

/// A live access token whose user is still Approved (suspension also deletes the tokens).
pub async fn find_access_token(
    pool: &PgPool,
    token: &str,
) -> Result<Option<OAuthGrant>, sqlx::Error> {
    delete_expired_oauth_records(pool).await?;
    sqlx::query_as::<_, (String, String, String, String)>(
        "SELECT client_id, user_id, scope, resource
         FROM oauth_access_tokens
         WHERE token_hash = $1
           AND expires_at > $2
           AND user_id IN (SELECT id FROM users WHERE status = 'Approved' AND privacy_version = $3)",
    )
    .bind(hash_token(token))
    .bind(timestamp_now())
    .bind(crate::auth::PRIVACY_VERSION)
    .fetch_optional(pool)
    .await?
    .map(|(client_id, user_id, scope, resource)| {
        Ok(OAuthGrant {
            client_id,
            user_id: parse_uuid(&user_id, "access token user id")?,
            scope,
            resource,
        })
    })
    .transpose()
}

/// Rotates a refresh token; scope and resource carry over from the old token.
#[allow(clippy::too_many_arguments)]
pub async fn rotate_refresh_token(
    pool: &PgPool,
    refresh_token: &str,
    client_id: &str,
    access_token: &str,
    replacement_refresh_token: &str,
    created_at: &str,
    access_expires_at: &str,
    refresh_expires_at: &str,
) -> Result<Option<OAuthGrant>, sqlx::Error> {
    let mut transaction = pool.begin().await?;
    // The revoke is the claim: a concurrent second rotation matches no row.
    let row = sqlx::query_as::<_, (String, String, String)>(
        "UPDATE oauth_refresh_tokens
         SET revoked_at = $4
         WHERE token_hash = $1
           AND client_id = $2
           AND revoked_at IS NULL
           AND expires_at > $3
           AND user_id IN (SELECT id FROM users WHERE status = 'Approved')
         RETURNING user_id, scope, resource",
    )
    .bind(hash_token(refresh_token))
    .bind(client_id)
    .bind(timestamp_now())
    .bind(created_at)
    .fetch_optional(&mut *transaction)
    .await?;
    let Some((user_id, scope, resource)) = row else {
        // Replaying an already-rotated token means it leaked: revoke the whole family.
        let replayed = sqlx::query_as::<_, (String,)>(
            "SELECT user_id FROM oauth_refresh_tokens
             WHERE token_hash = $1 AND client_id = $2 AND revoked_at IS NOT NULL",
        )
        .bind(hash_token(refresh_token))
        .bind(client_id)
        .fetch_optional(&mut *transaction)
        .await?;
        if let Some((user_id,)) = replayed {
            for sql in [
                "DELETE FROM oauth_refresh_tokens WHERE client_id = $1 AND user_id = $2",
                "DELETE FROM oauth_access_tokens WHERE client_id = $1 AND user_id = $2",
            ] {
                sqlx::query(sql)
                    .bind(client_id)
                    .bind(&user_id)
                    .execute(&mut *transaction)
                    .await?;
            }
        }
        transaction.commit().await?;
        return Ok(None);
    };
    let grant = OAuthGrant {
        client_id: client_id.to_owned(),
        user_id: parse_uuid(&user_id, "refresh token user id")?,
        scope,
        resource,
    };
    insert_token_pair_in_transaction(
        &mut transaction,
        access_token,
        replacement_refresh_token,
        &grant,
        created_at,
        access_expires_at,
        refresh_expires_at,
    )
    .await?;
    transaction.commit().await?;
    Ok(Some(grant))
}

pub async fn delete_expired_oauth_records(pool: &PgPool) -> Result<(), sqlx::Error> {
    let now = timestamp_now();
    sqlx::query(
        "DELETE FROM oauth_login_requests
         WHERE expires_at <= $1",
    )
    .bind(&now)
    .execute(pool)
    .await?;
    sqlx::query(
        "DELETE FROM oauth_authorization_codes
         WHERE expires_at <= $1",
    )
    .bind(&now)
    .execute(pool)
    .await?;
    sqlx::query(
        "DELETE FROM oauth_access_tokens
         WHERE expires_at <= $1",
    )
    .bind(&now)
    .execute(pool)
    .await?;
    sqlx::query(
        "DELETE FROM oauth_refresh_tokens
         WHERE expires_at <= $1",
    )
    .bind(&now)
    .execute(pool)
    .await?;
    Ok(())
}

pub fn timestamp_now() -> String {
    created_at_now()
}

pub fn timestamp_after(seconds: i64) -> String {
    (OffsetDateTime::now_utc() + time::Duration::seconds(seconds))
        .format(CREATED_AT_FORMAT)
        .expect("fixed timestamp format is valid")
}

async fn insert_token_pair_in_transaction(
    transaction: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    access_token: &str,
    refresh_token: &str,
    grant: &OAuthGrant,
    created_at: &str,
    access_expires_at: &str,
    refresh_expires_at: &str,
) -> Result<(), sqlx::Error> {
    for (table, token, expires_at) in [
        ("oauth_access_tokens", access_token, access_expires_at),
        ("oauth_refresh_tokens", refresh_token, refresh_expires_at),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO {table} (token_hash, client_id, user_id, scope, resource, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)"
        )))
        .bind(hash_token(token))
        .bind(&grant.client_id)
        .bind(grant.user_id.to_string())
        .bind(&grant.scope)
        .bind(&grant.resource)
        .bind(created_at)
        .bind(expires_at)
        .execute(&mut **transaction)
        .await?;
    }
    Ok(())
}

fn parse_uuid(value: &str, label: &str) -> Result<Uuid, sqlx::Error> {
    Uuid::parse_str(value).map_err(|_| protocol_error(&format!("stored {label} is invalid")))
}

/// One row of `admin_audit_log`. `admin` is the admin username, or "self" for a user's own action.
pub async fn audit_row(
    tx: &mut sqlx::PgConnection,
    admin: &str,
    user: (&str, &str),
    from: &str,
    to: &str,
    now: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO admin_audit_log
            (id, admin_username, user_id, user_email, from_status, to_status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(admin)
    .bind(user.0)
    .bind(user.1)
    .bind(from)
    .bind(to)
    .bind(now)
    .execute(tx)
    .await?;
    Ok(())
}

/// Removes the user row after the typed email matches; every owned row goes with it through
/// ON DELETE CASCADE (a test enumerates the schema so a new table without it fails). The audit
/// row has no FK and keeps the email as proof of deletion. Shared by admin and self-delete.
pub async fn delete_user_account(
    pool: &PgPool,
    id: &str,
    confirm_email: &str,
    actor: &str,
) -> Result<(), crate::error::ApiError> {
    use crate::error::ApiError;
    let unavailable = |_| ApiError::service_unavailable();
    let mut tx = pool.begin().await.map_err(unavailable)?;
    let (email, status) = sqlx::query_as::<_, (String, String)>(
        "SELECT email, status FROM users WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(unavailable)?
    .ok_or_else(ApiError::user_not_found)?;
    if !email.eq_ignore_ascii_case(confirm_email) {
        return Err(ApiError::confirm_email_mismatch());
    }
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(unavailable)?;
    audit_row(
        &mut tx,
        actor,
        (id, &email),
        &status,
        "Deleted",
        &timestamp_now(),
    )
    .await
    .map_err(unavailable)?;
    tx.commit().await.map_err(unavailable)
}
