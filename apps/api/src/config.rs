use std::{env, net::SocketAddr, path::PathBuf, str::FromStr};

use crate::admin::{AdminConfig, parse_cidrs};
use sqlx::postgres::PgConnectOptions;
use thiserror::Error;
use url::Url;

pub const DEFAULT_BIND: &str = "0.0.0.0:3000";
pub const DEFAULT_DATABASE_URL: &str = "postgresql://localhost/garmin_fit_extractor";
pub const DEFAULT_STATIC_DIR: &str = "apps/web/dist";

#[derive(Debug, Clone)]
pub struct GoogleConfig {
    pub client_id: String,
    pub client_secret: String,
    pub redirect_uri: String,
}

pub const DEFAULT_GARMIN_BASE_URL: &str = "https://personal.connectapi.garmin.com";

/// Garmin Personal API settings. `encryption_key` is None when the server secret is not set;
/// the Garmin endpoints then answer 503 and the rest of the app works.
#[derive(Clone)]
pub struct GarminConfig {
    pub encryption_key: Option<[u8; 32]>,
    pub base_url: String,
    /// How long the MCP `sync_garmin` tool waits for its job before answering with the job id.
    pub mcp_sync_wait: std::time::Duration,
}

/// The S3 store of race files (`GARMIN_FIT_S3_*`). Without it file requests answer 503.
#[derive(Clone)]
pub struct RaceFilesConfig {
    pub endpoint: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
}

impl std::fmt::Debug for RaceFilesConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RaceFilesConfig")
            .field("endpoint", &self.endpoint)
            .field("bucket", &self.bucket)
            .finish_non_exhaustive()
    }
}

impl Default for GarminConfig {
    fn default() -> Self {
        Self {
            encryption_key: None,
            base_url: DEFAULT_GARMIN_BASE_URL.to_owned(),
            mcp_sync_wait: std::time::Duration::from_secs(30),
        }
    }
}

impl std::fmt::Debug for GarminConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GarminConfig")
            .field("encryption_key", &self.encryption_key.map(|_| "<redacted>"))
            .field("base_url", &self.base_url)
            .finish()
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    pub admin: Option<AdminConfig>,
    pub bind: SocketAddr,
    pub database_url: String,
    pub static_dir: PathBuf,
    pub app_origin: Option<String>,
    pub google: Option<GoogleConfig>,
    pub garmin: GarminConfig,
    pub map_tiles: Option<PathBuf>,
    pub race_files: Option<RaceFilesConfig>,
    /// The most race files and images may take for the whole app (`GARMIN_FIT_RACE_FILES_MAX_GB`).
    pub race_files_max_bytes: i64,
}

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("GARMIN_FIT_BIND must be a socket address: {0}")]
    InvalidBind(String),
    #[error("GARMIN_FIT_APP_ORIGIN must be an HTTP(S) origin: {0}")]
    InvalidAppOrigin(String),
    #[error("GARMIN_FIT_TRUSTED_PROXIES must be comma-separated IPs or CIDRs: {0}")]
    InvalidTrustedProxies(String),
    #[error("DATABASE_URL must be a valid PostgreSQL URL: {0}")]
    InvalidDatabaseUrl(String),
    #[error("Google OAuth configuration must set all three variables")]
    InvalidGoogleConfig,
    #[error("GARMIN_FIT_KEY_ENCRYPTION_KEY must be 32 bytes, base64-encoded")]
    InvalidKeyEncryptionKey,
    #[error("GARMIN_FIT_GARMIN_BASE_URL must be an HTTP(S) URL")]
    InvalidGarminBaseUrl,
    #[error("ADMIN_PASSWORD_HASH must be an argon2id PHC string (see the admin-hash binary)")]
    InvalidAdminPasswordHash,
    #[error(
        "GARMIN_FIT_S3_ENDPOINT, GARMIN_FIT_S3_ACCESS_KEY and GARMIN_FIT_S3_SECRET_KEY must be set together"
    )]
    InvalidRaceFilesConfig,
    #[error("GARMIN_FIT_RACE_FILES_MAX_GB must be a whole number of gigabytes")]
    InvalidRaceFilesLimit,
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        let bind = env::var("GARMIN_FIT_BIND").unwrap_or_else(|_| DEFAULT_BIND.to_owned());
        let database_url = nonempty_env("DATABASE_URL")
            .or_else(|| nonempty_env("GARMIN_FIT_DATABASE_URL"))
            .unwrap_or_else(|| DEFAULT_DATABASE_URL.to_owned());
        let static_dir = env::var("GARMIN_FIT_STATIC_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from(DEFAULT_STATIC_DIR));
        let app_origin = nonempty_env("GARMIN_FIT_APP_ORIGIN")
            .map(|value| {
                parse_app_origin(&value).map_err(|_| ConfigError::InvalidAppOrigin(value.clone()))
            })
            .transpose()?;
        let bind = bind
            .parse()
            .map_err(|_| ConfigError::InvalidBind(bind.clone()))?;
        validate_database_url(&database_url)
            .map_err(|_| ConfigError::InvalidDatabaseUrl(database_url.clone()))?;
        let google_values = [
            nonempty_env("GARMIN_FIT_GOOGLE_CLIENT_ID"),
            nonempty_env("GARMIN_FIT_GOOGLE_CLIENT_SECRET"),
            nonempty_env("GARMIN_FIT_GOOGLE_REDIRECT_URI"),
        ];
        let google = match google_values {
            [None, None, None] => None,
            [Some(client_id), Some(client_secret), Some(redirect_uri)] => Some(GoogleConfig {
                client_id,
                client_secret,
                redirect_uri,
            }),
            _ => return Err(ConfigError::InvalidGoogleConfig),
        };

        let encryption_key = nonempty_env("GARMIN_FIT_KEY_ENCRYPTION_KEY")
            .map(|value| parse_encryption_key(&value))
            .transpose()?;
        let mut base_url = nonempty_env("GARMIN_FIT_GARMIN_BASE_URL")
            .unwrap_or_else(|| DEFAULT_GARMIN_BASE_URL.to_owned());
        base_url.truncate(base_url.trim_end_matches('/').len());
        if !Url::parse(&base_url).is_ok_and(|u| matches!(u.scheme(), "http" | "https")) {
            return Err(ConfigError::InvalidGarminBaseUrl);
        }

        // Both values or neither: a half-configured admin stays off (every /api/admin/* is 503).
        let admin = match (
            nonempty_env("ADMIN_USERNAME"),
            nonempty_env("ADMIN_PASSWORD_HASH"),
        ) {
            (Some(username), Some(hash)) => {
                let mut admin = AdminConfig::new(username, hash)
                    .map_err(|_| ConfigError::InvalidAdminPasswordHash)?;
                if let Some(list) = nonempty_env("GARMIN_FIT_TRUSTED_PROXIES") {
                    admin.trusted_proxies =
                        parse_cidrs(&list).ok_or(ConfigError::InvalidTrustedProxies(list))?;
                }
                Some(admin)
            }
            _ => None,
        };

        let race_files = match [
            nonempty_env("GARMIN_FIT_S3_ENDPOINT"),
            nonempty_env("GARMIN_FIT_S3_ACCESS_KEY"),
            nonempty_env("GARMIN_FIT_S3_SECRET_KEY"),
        ] {
            [None, None, None] => None,
            [Some(endpoint), Some(access_key), Some(secret_key)] => Some(RaceFilesConfig {
                endpoint,
                bucket: nonempty_env("GARMIN_FIT_S3_BUCKET")
                    .unwrap_or_else(|| "race-files".to_owned()),
                access_key,
                secret_key,
            }),
            _ => return Err(ConfigError::InvalidRaceFilesConfig),
        };
        let race_files_max_bytes = nonempty_env("GARMIN_FIT_RACE_FILES_MAX_GB")
            .map_or(Ok(20), |value| value.trim().parse::<u32>())
            .map_err(|_| ConfigError::InvalidRaceFilesLimit)?;
        let race_files_max_bytes = i64::from(race_files_max_bytes) << 30;

        Ok(Self {
            garmin: GarminConfig {
                encryption_key,
                base_url,
                ..GarminConfig::default()
            },
            admin,
            bind,
            database_url,
            map_tiles: nonempty_env("GARMIN_FIT_MAP_TILES").map(PathBuf::from),
            race_files,
            race_files_max_bytes,
            static_dir,
            google,
            app_origin,
        })
    }
}

fn nonempty_env(name: &str) -> Option<String> {
    env::var(name).ok().filter(|value| !value.trim().is_empty())
}

fn parse_encryption_key(value: &str) -> Result<[u8; 32], ConfigError> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    STANDARD
        .decode(value.trim())
        .ok()
        .and_then(|bytes| <[u8; 32]>::try_from(bytes).ok())
        .ok_or(ConfigError::InvalidKeyEncryptionKey)
}

fn parse_app_origin(value: &str) -> Result<String, ()> {
    let value = value.trim();
    let parsed = Url::parse(value).map_err(|_| ())?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || !matches!(parsed.path(), "" | "/")
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || !parsed.origin().is_tuple()
    {
        return Err(());
    }
    Ok(parsed.origin().ascii_serialization())
}

fn validate_database_url(value: &str) -> Result<(), ()> {
    let parsed = url::Url::parse(value).map_err(|_| ())?;
    if !matches!(parsed.scheme(), "postgres" | "postgresql") {
        return Err(());
    }
    PgConnectOptions::from_str(value).map_err(|_| ())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{parse_app_origin, parse_encryption_key, validate_database_url};

    #[test]
    fn encryption_key_must_be_32_base64_bytes() {
        assert!(parse_encryption_key(&format!("{}=", "A".repeat(43))).is_ok());
        assert!(parse_encryption_key("c2hvcnQ=").is_err());
        assert!(parse_encryption_key("not base64!").is_err());
    }

    #[test]
    fn accepts_postgres_url_schemes_only() {
        assert!(validate_database_url("postgres://user:pass@localhost/db").is_ok());
        assert!(validate_database_url("postgresql://user:pass@localhost/db").is_ok());
        assert!(validate_database_url("sqlite://data/test.sqlite").is_err());
        assert!(validate_database_url("mysql://user:pass@localhost/db").is_err());
        assert!(validate_database_url("not a database url").is_err());
    }

    #[test]
    fn validates_app_origin_and_normalizes_url_origin() {
        assert_eq!(
            parse_app_origin(" https://fit.example.test/ ").unwrap(),
            "https://fit.example.test"
        );
        assert_eq!(
            parse_app_origin("https://fit.example.test:443").unwrap(),
            "https://fit.example.test"
        );
        assert_eq!(
            parse_app_origin("http://127.0.0.1:5173").unwrap(),
            "http://127.0.0.1:5173"
        );
        for value in [
            "fit.example.test",
            "ftp://fit.example.test",
            "https://fit.example.test/path",
            "https://fit.example.test?query",
            "https://user:password@fit.example.test",
        ] {
            assert!(
                parse_app_origin(value).is_err(),
                "expected invalid origin: {value}"
            );
        }
    }
}
