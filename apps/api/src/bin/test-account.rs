//! Operator command (ADR 0019): prints one-hour credentials for the Test Account as one JSON line.
//! It takes no user argument, so it cannot open anyone else's account. The API owns migrations.
use std::process::ExitCode;

use garmin_fit_extractor_api::{
    auth::{PRIVACY_VERSION, TEST_ACCOUNT_ID, hash_token},
    config::Config,
    db,
    routes::oauth::{PLAN_SCOPE, RACES_SCOPE, READ_SCOPE, mcp_resource},
};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

const USAGE: &str = "usage: test-account [--reset]";
/// A Google `sub` is all digits, so no sign-in can claim this row.
const SUBJECT: &str = "test-account";
const EMAIL: &str = "test-account@runners-garage.test";
const NAME: &str = "บัญชีทดสอบ (Test Account)";
/// Not a URL, so the token endpoint refuses it as `invalid_client`.
const CLIENT_ID: &str = "test-account";
const TTL_SECONDS: i64 = 60 * 60;
const NOT_APPROVED: &str = "the Test Account is not Approved; nothing was issued or changed";
// Database errors are not echoed: a connection error can quote the URL and its password.
const DATABASE: &str = "database operation failed";

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let reset = match args.as_slice() {
        [] => false,
        [flag] if flag == "--reset" => true,
        _ => {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    match run(reset).await {
        Ok(credentials) => {
            println!("{credentials}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("test-account: {error}");
            ExitCode::FAILURE
        }
    }
}

async fn run(reset: bool) -> Result<Value, &'static str> {
    // The config error is not echoed either: it quotes an invalid DATABASE_URL.
    let config = Config::from_env()
        .map_err(|_| "invalid configuration; check DATABASE_URL and GARMIN_FIT_APP_ORIGIN")?;
    let pool = PgPool::connect(&config.database_url)
        .await
        .map_err(|_| "cannot connect to the database")?;
    let mut tx = pool.begin().await.map_err(|_| DATABASE)?;
    if reset {
        delete(&mut tx).await?;
    }
    let credentials = issue(&mut tx, config.app_origin.as_deref()).await?;
    tx.commit().await.map_err(|_| DATABASE)?;
    Ok(credentials)
}

/// Reset must not be a way around the off switch, so only an Approved account is deleted. The row
/// lock holds off a suspension until the whole command commits.
async fn delete(tx: &mut PgConnection) -> Result<(), &'static str> {
    let found: Option<(String, String)> =
        sqlx::query_as("SELECT id, status FROM users WHERE google_subject = $1 FOR UPDATE")
            .bind(SUBJECT)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|_| DATABASE)?;
    let Some((id, status)) = found else {
        return Ok(());
    };
    if status != "Approved" {
        return Err(NOT_APPROVED);
    }
    db::delete_user_in_transaction(&mut *tx, &id, EMAIL, SUBJECT)
        .await
        .map_err(|_| DATABASE)?;
    // Events outlive the account that added them; nobody else can see these.
    sqlx::query("DELETE FROM race_events WHERE test_only")
        .execute(&mut *tx)
        .await
        .map_err(|_| DATABASE)?;
    Ok(())
}

async fn issue(tx: &mut PgConnection, origin: Option<&str>) -> Result<Value, &'static str> {
    let now = db::timestamp_now();
    let expires_at = db::timestamp_after(TTL_SECONDS);
    sqlx::query(
        "INSERT INTO users
            (id, google_subject, email, display_name, status, created_at, updated_at,
             privacy_version, privacy_accepted_at)
         VALUES ($1, $2, $3, $4, 'Approved', $5, $5, $6, $5)
         ON CONFLICT (google_subject) DO NOTHING",
    )
    .bind(TEST_ACCOUNT_ID.to_string())
    .bind(SUBJECT)
    .bind(EMAIL)
    .bind(NAME)
    .bind(&now)
    .bind(PRIVACY_VERSION)
    .execute(&mut *tx)
    .await
    .map_err(|_| DATABASE)?;
    let (id, status): (String, String) =
        sqlx::query_as("SELECT id, status FROM users WHERE google_subject = $1 FOR UPDATE")
            .bind(SUBJECT)
            .fetch_one(&mut *tx)
            .await
            .map_err(|_| DATABASE)?;
    if status != "Approved" {
        return Err(NOT_APPROVED);
    }
    sqlx::query(
        "UPDATE users SET privacy_version = $2, privacy_accepted_at = $3, updated_at = $3
         WHERE id = $1 AND privacy_version IS DISTINCT FROM $2",
    )
    .bind(&id)
    .bind(PRIVACY_VERSION)
    .bind(&now)
    .execute(&mut *tx)
    .await
    .map_err(|_| DATABASE)?;

    let session = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4)",
    )
    .bind(hash_token(&session))
    .bind(&id)
    .bind(&now)
    .bind(&expires_at)
    .execute(&mut *tx)
    .await
    .map_err(|_| DATABASE)?;

    // An access token only: with no refresh token there is nothing to renew.
    let mut mcp_token = None;
    if let Some(origin) = origin {
        let token: String = rand::random::<[u8; 32]>()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        sqlx::query(
            "INSERT INTO oauth_access_tokens
                (token_hash, client_id, user_id, scope, resource, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(hash_token(&token))
        .bind(CLIENT_ID)
        .bind(&id)
        .bind(format!("{READ_SCOPE} {PLAN_SCOPE} {RACES_SCOPE}"))
        .bind(mcp_resource(origin))
        .bind(&now)
        .bind(&expires_at)
        .execute(&mut *tx)
        .await
        .map_err(|_| DATABASE)?;
        mcp_token = Some(token);
    }
    Ok(json!({"session": session, "mcpToken": mcp_token, "expiresAt": expires_at}))
}
