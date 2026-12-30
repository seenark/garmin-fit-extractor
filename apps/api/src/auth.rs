use axum::{extract::FromRequestParts, http::request::Parts};
use axum_extra::extract::CookieJar;
use openidconnect::{
    ClientId, ClientSecret, EndpointMaybeSet, EndpointNotSet, EndpointSet, IssuerUrl, RedirectUrl,
    core::{CoreClient, CoreProviderMetadata},
};
use reqwest::Client;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::time::Duration as StdDuration;
use tokio::sync::OnceCell;
use uuid::Uuid;

use crate::{
    admin::AdminConfig,
    app::AppState,
    cimd::{CimdConfig, CimdResolver},
    config::{GarminConfig, GoogleConfig},
    db,
    error::ApiError,
    model::{UserProfile, UserStatus},
};

type GoogleClient = CoreClient<
    EndpointSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointMaybeSet,
    EndpointMaybeSet,
>;

/// Bump with the web's PRIVACY_VERSION (apps/web/src/lib/privacy.ts) and the policy text; every user must then re-accept.
pub const PRIVACY_VERSION: &str = "2026-12-31";
pub const SESSION_COOKIE: &str = "garmin_fit_session";
pub const SESSION_TTL_SECONDS: i64 = 30 * 24 * 60 * 60;
/// The Test Account (ADR 0019). Version 8, so it never equals a v7 sign-up id or a v5 test-login id.
pub const TEST_ACCOUNT_ID: Uuid = Uuid::from_u128(0x7e57_acc0_0000_8000_8000_0000_0000_0001);

pub struct AuthState {
    pub google: Option<GoogleConfig>,
    pub garmin: GarminConfig,
    pub admin: Option<AdminConfig>,
    pub client: Client,
    pub cimd: CimdResolver,
    pub oidc_client: OnceCell<GoogleClient>,
}

impl AuthState {
    pub fn new(google: Option<GoogleConfig>) -> Self {
        let client = Client::builder()
            .connect_timeout(StdDuration::from_secs(5))
            .timeout(StdDuration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("bounded redirect-disabled HTTP client should build");
        Self {
            google,
            garmin: GarminConfig::default(),
            admin: None,
            client,
            cimd: CimdResolver::new(CimdConfig::default()),
            oidc_client: OnceCell::new(),
        }
    }

    pub fn with_garmin(mut self, garmin: GarminConfig) -> Self {
        self.garmin = garmin;
        self
    }

    pub fn with_cimd(mut self, config: CimdConfig) -> Self {
        self.cimd = CimdResolver::new(config);
        self
    }

    pub fn with_admin(mut self, admin: Option<AdminConfig>) -> Self {
        self.admin = admin;
        self
    }

    pub async fn oidc_client(&self) -> Result<&GoogleClient, ApiError> {
        let Some(google) = self.google.clone() else {
            return Err(ApiError::auth_not_configured());
        };
        self.oidc_client
            .get_or_try_init(|| async move {
                discover_client(google, self.client.clone())
                    .await
                    .map_err(|error| error.to_owned())
            })
            .await
            .map_err(|_| ApiError::auth_provider_unavailable())
    }
}

async fn discover_client(
    google: GoogleConfig,
    client: Client,
) -> Result<GoogleClient, &'static str> {
    let issuer = IssuerUrl::new("https://accounts.google.com".to_owned())
        .map_err(|_| "invalid Google issuer URL")?;
    let metadata = CoreProviderMetadata::discover_async(issuer, &client)
        .await
        .map_err(|_| "Google provider discovery failed")?;
    let redirect_uri =
        RedirectUrl::new(google.redirect_uri).map_err(|_| "invalid Google redirect URI")?;
    Ok(CoreClient::from_provider_metadata(
        metadata,
        ClientId::new(google.client_id),
        Some(ClientSecret::new(google.client_secret)),
    )
    .set_redirect_uri(redirect_uri))
}

#[derive(Clone, Debug)]
pub struct AuthenticatedUser {
    pub user_id: Uuid,
    pub email: String,
    pub display_name: Option<String>,
}

impl FromRequestParts<AppState> for AuthenticatedUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let jar = CookieJar::from_headers(&parts.headers);
        let Some(token) = jar
            .get(SESSION_COOKIE)
            .map(|cookie| cookie.value().to_owned())
        else {
            return Err(ApiError::auth_required());
        };

        let Some(user) = session_user(&state.db, &token).await? else {
            return Err(ApiError::auth_required());
        };
        if user.status != UserStatus::Approved {
            return Err(ApiError::account_not_approved(user.status));
        }
        if user.privacy_consent_required {
            return Err(ApiError::privacy_consent_required());
        }
        Ok(Self {
            user_id: user.id,
            email: user.email,
            display_name: user.display_name,
        })
    }
}

pub async fn session_user(pool: &PgPool, token: &str) -> Result<Option<UserProfile>, ApiError> {
    let now = db::timestamp_now();
    sqlx::query(
        "DELETE FROM sessions
         WHERE expires_at <= $1",
    )
    .bind(&now)
    .execute(pool)
    .await
    .map_err(|_| ApiError::service_unavailable())?;

    let row = sqlx::query_as::<_, (String, String, Option<String>, String, Option<String>, bool)>(
        "SELECT u.id, u.email, u.display_name, u.status, u.privacy_version, u.race_editor
         FROM sessions AS s
         JOIN users AS u ON u.id = s.user_id
         WHERE s.token_hash = $1
           AND s.expires_at > $2",
    )
    .bind(hash_token(token))
    .bind(&now)
    .fetch_optional(pool)
    .await
    .map_err(|_| ApiError::service_unavailable())?;

    row.map(
        |(id, email, display_name, status, privacy_version, race_editor)| {
            Ok(UserProfile {
                id: Uuid::parse_str(&id).map_err(|_| ApiError::service_unavailable())?,
                email,
                display_name,
                status: UserStatus::parse(&status).ok_or_else(ApiError::service_unavailable)?,
                privacy_consent_required: privacy_version.as_deref() != Some(PRIVACY_VERSION),
                privacy_version,
                race_editor,
            })
        },
    )
    .transpose()
}

pub fn hash_token(value: &str) -> String {
    Sha256::digest(value.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
