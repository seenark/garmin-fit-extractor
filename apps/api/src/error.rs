use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use thiserror::Error;

use crate::model::{ApiErrorBody, ApiErrorDetail, UserStatus};

#[derive(Debug, Error)]
#[error("FIT payload is invalid")]
pub enum FitError {
    #[error("FIT payload is invalid")]
    InvalidFit,
    #[error("{code}: {reason}")]
    UnsupportedRun {
        code: &'static str,
        reason: &'static str,
    },
    #[error("{code}: {reason}")]
    ProcessingFailed {
        code: &'static str,
        reason: &'static str,
    },
}

#[derive(Clone, Debug)]
pub struct ApiError {
    status: StatusCode,
    code: &'static str,
    message: &'static str,
    file_name: Option<String>,
    account_status: Option<UserStatus>,
    location: Option<&'static std::panic::Location<'static>>,
}

impl ApiError {
    pub const fn new(status: StatusCode, code: &'static str, message: &'static str) -> Self {
        Self {
            status,
            code,
            message,
            file_name: None,
            account_status: None,
            location: None,
        }
    }

    pub fn at(mut self, location: &'static std::panic::Location<'static>) -> Self {
        self.location = Some(location);
        self
    }

    pub fn location(&self) -> Option<&'static std::panic::Location<'static>> {
        self.location
    }

    pub fn with_file_name(mut self, file_name: String) -> Self {
        self.file_name = Some(file_name);
        self
    }

    pub const fn code(&self) -> &'static str {
        self.code
    }

    pub const fn message(&self) -> &'static str {
        self.message
    }

    /// True for a failed database statement, which aborts any open transaction.
    pub fn is_database_error(&self) -> bool {
        self.code == "DATABASE_ERROR"
    }

    pub const fn invalid_multipart() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_MULTIPART",
            "The multipart request is invalid.",
        )
    }
    pub const fn empty_batch() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "EMPTY_BATCH",
            "Upload at least one FIT or ZIP file.",
        )
    }
    pub const fn unknown_field() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "UNKNOWN_FIELD",
            "Only the files field is accepted.",
        )
    }
    pub const fn too_many_files() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "TOO_MANY_FILES",
            "Upload at most 10 FIT or ZIP files.",
        )
    }
    pub const fn request_too_large() -> Self {
        Self::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "REQUEST_TOO_LARGE",
            "The upload request is too large.",
        )
    }
    pub const fn invalid_file_name() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_FILE_NAME",
            "File name must end with .zip and be at most 255 bytes.",
        )
    }
    pub const fn file_too_large() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "FILE_TOO_LARGE",
            "Uploaded ZIP or extracted FIT file is larger than the 20-megabyte limit.",
        )
    }
    pub const fn invalid_zip() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_ZIP",
            "File is not a valid ZIP archive or failed its integrity check.",
        )
    }
    pub const fn archive_limit_exceeded() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "ARCHIVE_LIMIT_EXCEEDED",
            "ZIP archive exceeds the extracted FIT limits.",
        )
    }
    pub const fn invalid_fit() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_FIT",
            "File is not a valid FIT file or failed its integrity check.",
        )
    }
    pub const fn invalid_pagination() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_PAGINATION",
            "limit must be 1–100 and offset must be nonnegative.",
        )
    }
    pub const fn invalid_id() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_ID",
            "Extraction ID must be a valid UUID.",
        )
    }
    pub const fn not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "Run activity was not found.",
        )
    }
    pub const fn api_route_not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "API route was not found.",
        )
    }
    pub const fn invalid_view() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_VIEW",
            "view must be normalized or raw.",
        )
    }
    pub const fn extraction_failed() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "EXTRACTION_FAILED",
            "JSON is unavailable for a failed extraction.",
        )
    }
    pub const fn processing_error() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "PROCESSING_ERROR",
            "The FIT file could not be processed.",
        )
    }
    pub const fn database_error() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "DATABASE_ERROR",
            "The extraction could not be saved.",
        )
    }
    pub const fn service_unavailable() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "SERVICE_UNAVAILABLE",
            "The service is temporarily unavailable.",
        )
    }
}

impl ApiError {
    pub const fn account_not_approved(status: UserStatus) -> Self {
        let mut error = Self::new(
            StatusCode::FORBIDDEN,
            "ACCOUNT_NOT_APPROVED",
            "This account is not approved yet.",
        );
        error.account_status = Some(status);
        error
    }
}
impl ApiError {
    pub const fn auth_required() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "AUTH_REQUIRED",
            "Sign in with Google to continue.",
        )
    }
    pub const fn auth_not_configured() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "AUTH_NOT_CONFIGURED",
            "Google sign-in is not configured.",
        )
    }
    pub const fn auth_provider_unavailable() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "AUTH_PROVIDER_UNAVAILABLE",
            "Google sign-in is temporarily unavailable.",
        )
    }
}
impl ApiError {
    pub const fn admin_not_configured() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "ADMIN_NOT_CONFIGURED",
            "Admin access is not configured.",
        )
    }
    pub const fn admin_auth_required() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "ADMIN_AUTH_REQUIRED",
            "Sign in as admin to continue.",
        )
    }
    pub const fn admin_invalid_credentials() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "ADMIN_INVALID_CREDENTIALS",
            "Username or password is incorrect.",
        )
    }
    pub const fn admin_locked() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "ADMIN_LOCKED",
            "Too many failed sign-in attempts. Try again later.",
        )
    }
    pub const fn admin_busy() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "ADMIN_BUSY",
            "Too many sign-in checks are running. Try again shortly.",
        )
    }
    pub const fn admin_cross_site() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "CROSS_SITE_REQUEST",
            "Admin requests must come from the app's own origin.",
        )
    }
    pub const fn user_not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "USER_NOT_FOUND",
            "User was not found.",
        )
    }
    pub fn user_wrong_status(required: UserStatus) -> Self {
        let (code, message) = match required {
            UserStatus::Pending => (
                "USER_NOT_PENDING",
                "Only a Pending user can be approved or rejected.",
            ),
            UserStatus::Approved => (
                "USER_NOT_APPROVED",
                "Only an Approved user can be suspended.",
            ),
            _ => (
                "USER_NOT_SUSPENDED",
                "Only a Suspended user can be reactivated.",
            ),
        };
        Self::new(StatusCode::CONFLICT, code, message)
    }
    pub const fn confirm_email_mismatch() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "CONFIRM_EMAIL_MISMATCH",
            "confirmEmail must equal the user's email.",
        )
    }
    /// 403 from the shared user extractor while the account has not accepted the current policy.
    pub const fn privacy_consent_required() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "PRIVACY_CONSENT_REQUIRED",
            "Accept the current Privacy Policy to continue.",
        )
    }
    /// 400 when a login or accept request does not name the current policy version.
    pub const fn privacy_version_invalid() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "PRIVACY_CONSENT_REQUIRED",
            "Send the current Privacy Policy version as consent.",
        )
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(ApiErrorBody {
                error: ApiErrorDetail {
                    code: self.code.to_owned(),
                    message: self.message.to_owned(),
                    file_name: self.file_name,
                    status: self.account_status,
                },
            }),
        )
            .into_response()
    }
}
