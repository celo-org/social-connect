use axum::Json;
use axum::http::StatusCode;
use axum::response::IntoResponse;

// The TS signer's error and warning strings, byte for byte
// (`packages/common/src/interfaces/errors.ts`).
pub const UNKNOWN_ERROR: &str = "CELO_ODIS_ERR_00 Something went wrong";
pub const DATABASE_INSERT_FAILURE: &str = "CELO_ODIS_ERR_02 DB_ERR Failed to insert database entry";
pub const DATABASE_GET_FAILURE: &str = "CELO_ODIS_ERR_03 DB_ERR Failed to get database entry";
pub const KEY_FETCH_ERROR: &str = "CELO_ODIS_ERR_04 INIT_ERR Failed to retrieve key from keystore";
pub const SIGNATURE_COMPUTATION_FAILURE: &str =
    "CELO_ODIS_ERR_05 SIG_ERR Failed to compute BLS signature";
pub const TIMEOUT_FROM_SIGNER: &str = "CELO_ODIS_ERR_10 SIG_ERR Timeout from signer";
pub const FULL_NODE_ERROR: &str = "CELO_ODIS_ERR_11 NODE_ERR Failed to read on-chain state";
pub const FAILURE_TO_GET_PERFORMED_QUERY_COUNT: &str =
    "CELO_ODIS_ERR_24 DB_ERR Failed to read performedQueryCount from signer db";
pub const FAILURE_TO_GET_TOTAL_QUOTA: &str =
    "CELO_ODIS_ERR_25 NODE_ERR Failed to read on-chain state to calculate total quota";
pub const FAILURE_TO_GET_DEK: &str =
    "CELO_ODIS_ERR_27 NODE_ERR Failed to read user's DEK from full-node";
pub const INVALID_INPUT: &str = "CELO_ODIS_WARN_01 BAD_INPUT Invalid input parameters";
pub const UNAUTHENTICATED_USER: &str =
    "CELO_ODIS_WARN_02 BAD_INPUT Missing or invalid authentication";
pub const EXCEEDED_QUOTA: &str = "CELO_ODIS_WARN_03 QUOTA Requester exceeded service query quota";
pub const DUPLICATE_REQUEST_TO_GET_PARTIAL_SIG: &str =
    "CELO_ODIS_WARN_04 BAD_INPUT Attempt to replay partial signature request";
pub const INVALID_KEY_VERSION_REQUEST: &str =
    "CELO_ODIS_WARN_12 BAD_INPUT Request key version header is invalid";
pub const API_UNAVAILABLE: &str = "CELO_ODIS_WARN_13 BAD_INPUT API is unavailable";

/// Error/warning codes matching the TS `ErrorMessage` and `WarningMessage` enums.
/// Only PNP-relevant codes are included for now.
#[derive(Debug, Clone, PartialEq)]
pub enum OdisError {
    /// 400 — invalid request body or parameters
    InvalidInput,
    /// 400 — invalid key version header
    InvalidKeyVersion,
    /// 401 — missing or invalid authentication
    UnauthenticatedUser,
    /// 403 — exceeded service query quota
    ExceededQuota {
        total_quota: u32,
        performed_query_count: u32,
    },
    /// 500 — the signing key could not be fetched or the BLS signature
    /// computation failed
    SignatureComputationFailure {
        total_quota: u32,
        performed_query_count: u32,
    },
    /// 500 — database read/write failed
    DatabaseError,
    /// 500 — failed to record a request or charge its quota
    DatabaseInsertFailure,
    /// 500 — failed to read an account's used quota
    FailureToGetPerformedQueryCount,
    /// 500 — failed to retrieve key from keystore
    KeyFetchError,
    /// 500 — generic unknown error
    Unknown,
    /// 500 — timeout
    Timeout,
    /// 500 — failed to read on-chain state
    FullNodeError,
    /// 500 — failed to read on-chain state to calculate total quota
    FailureToGetTotalQuota,
    /// 500 — failed to read user's DEK from full-node
    FailureToGetDek,
    /// 503 — API is unavailable (disabled)
    ApiUnavailable,
}

impl OdisError {
    pub fn status_code(&self) -> StatusCode {
        match self {
            Self::InvalidInput | Self::InvalidKeyVersion => StatusCode::BAD_REQUEST,
            Self::UnauthenticatedUser => StatusCode::UNAUTHORIZED,
            Self::ExceededQuota { .. } => StatusCode::FORBIDDEN,
            Self::SignatureComputationFailure { .. }
            | Self::DatabaseError
            | Self::DatabaseInsertFailure
            | Self::FailureToGetPerformedQueryCount
            | Self::KeyFetchError
            | Self::Unknown
            | Self::Timeout
            | Self::FullNodeError
            | Self::FailureToGetTotalQuota
            | Self::FailureToGetDek => StatusCode::INTERNAL_SERVER_ERROR,
            Self::ApiUnavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    /// The ODIS error/warning string sent in JSON responses, matching the TS enum values.
    pub fn error_code(&self) -> &'static str {
        match self {
            Self::InvalidInput => INVALID_INPUT,
            Self::InvalidKeyVersion => INVALID_KEY_VERSION_REQUEST,
            Self::UnauthenticatedUser => UNAUTHENTICATED_USER,
            Self::ExceededQuota { .. } => EXCEEDED_QUOTA,
            Self::SignatureComputationFailure { .. } => SIGNATURE_COMPUTATION_FAILURE,
            Self::DatabaseError => DATABASE_GET_FAILURE,
            Self::DatabaseInsertFailure => DATABASE_INSERT_FAILURE,
            Self::FailureToGetPerformedQueryCount => FAILURE_TO_GET_PERFORMED_QUERY_COUNT,
            Self::KeyFetchError => KEY_FETCH_ERROR,
            Self::Unknown => UNKNOWN_ERROR,
            Self::Timeout => TIMEOUT_FROM_SIGNER,
            Self::FullNodeError => FULL_NODE_ERROR,
            Self::FailureToGetTotalQuota => FAILURE_TO_GET_TOTAL_QUOTA,
            Self::FailureToGetDek => FAILURE_TO_GET_DEK,
            Self::ApiUnavailable => API_UNAVAILABLE,
        }
    }
}

impl std::fmt::Display for OdisError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.error_code())
    }
}

impl std::error::Error for OdisError {}

/// JSON error response: `{ success: false, version, error }`.
/// `ExceededQuota` and `SignatureComputationFailure` additionally include
/// `totalQuota` and `performedQueryCount`, as in the TS signer.
impl IntoResponse for OdisError {
    fn into_response(self) -> axum::response::Response {
        let mut body = serde_json::json!({
            "success": false,
            "version": env!("CARGO_PKG_VERSION"),
            "error": self.error_code(),
        });
        if let Self::ExceededQuota {
            total_quota,
            performed_query_count,
        }
        | Self::SignatureComputationFailure {
            total_quota,
            performed_query_count,
        } = &self
        {
            body["totalQuota"] = serde_json::json!(total_quota);
            body["performedQueryCount"] = serde_json::json!(performed_query_count);
        }
        (self.status_code(), Json(body)).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_codes_match_expected() {
        assert_eq!(
            OdisError::InvalidInput.status_code(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            OdisError::InvalidKeyVersion.status_code(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            OdisError::UnauthenticatedUser.status_code(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            OdisError::ExceededQuota {
                total_quota: 0,
                performed_query_count: 0
            }
            .status_code(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            OdisError::SignatureComputationFailure {
                total_quota: 0,
                performed_query_count: 0
            }
            .status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::DatabaseError.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::DatabaseInsertFailure.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::FailureToGetPerformedQueryCount.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::KeyFetchError.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::Unknown.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::Timeout.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::FullNodeError.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::FailureToGetTotalQuota.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::FailureToGetDek.status_code(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            OdisError::ApiUnavailable.status_code(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[test]
    fn error_codes_match_ts_enum_values() {
        assert!(
            OdisError::InvalidInput
                .error_code()
                .starts_with("CELO_ODIS_WARN_01")
        );
        assert!(
            OdisError::InvalidKeyVersion
                .error_code()
                .starts_with("CELO_ODIS_WARN_12")
        );
        assert!(
            OdisError::UnauthenticatedUser
                .error_code()
                .starts_with("CELO_ODIS_WARN_02")
        );
        assert!(
            OdisError::ExceededQuota {
                total_quota: 0,
                performed_query_count: 0
            }
            .error_code()
            .starts_with("CELO_ODIS_WARN_03")
        );
        assert!(
            OdisError::SignatureComputationFailure {
                total_quota: 0,
                performed_query_count: 0
            }
            .error_code()
            .starts_with("CELO_ODIS_ERR_05")
        );
        assert!(
            OdisError::DatabaseError
                .error_code()
                .starts_with("CELO_ODIS_ERR_03")
        );
        assert!(
            OdisError::DatabaseInsertFailure
                .error_code()
                .starts_with("CELO_ODIS_ERR_02")
        );
        assert!(
            OdisError::FailureToGetPerformedQueryCount
                .error_code()
                .starts_with("CELO_ODIS_ERR_24")
        );
        assert!(
            OdisError::KeyFetchError
                .error_code()
                .starts_with("CELO_ODIS_ERR_04")
        );
        assert!(
            OdisError::Unknown
                .error_code()
                .starts_with("CELO_ODIS_ERR_00")
        );
        assert!(
            OdisError::Timeout
                .error_code()
                .starts_with("CELO_ODIS_ERR_10")
        );
        assert!(
            OdisError::FullNodeError
                .error_code()
                .starts_with("CELO_ODIS_ERR_11")
        );
        assert!(
            OdisError::FailureToGetTotalQuota
                .error_code()
                .starts_with("CELO_ODIS_ERR_25")
        );
        assert!(
            OdisError::FailureToGetDek
                .error_code()
                .starts_with("CELO_ODIS_ERR_27")
        );
        assert!(
            OdisError::ApiUnavailable
                .error_code()
                .starts_with("CELO_ODIS_WARN_13")
        );
    }

    #[test]
    fn display_matches_error_code() {
        let err = OdisError::InvalidInput;
        assert_eq!(err.to_string(), err.error_code());
    }

    #[tokio::test]
    async fn into_response_produces_json_error_with_quota_fields() {
        use http_body_util::BodyExt;

        let cases = [
            (
                OdisError::ExceededQuota {
                    total_quota: 10,
                    performed_query_count: 7,
                },
                StatusCode::FORBIDDEN,
                "CELO_ODIS_WARN_03 QUOTA Requester exceeded service query quota",
            ),
            (
                OdisError::SignatureComputationFailure {
                    total_quota: 10,
                    performed_query_count: 7,
                },
                StatusCode::INTERNAL_SERVER_ERROR,
                "CELO_ODIS_ERR_05 SIG_ERR Failed to compute BLS signature",
            ),
        ];
        for (error, status, code) in cases {
            let response = error.into_response();
            assert_eq!(response.status(), status);

            let body = response.into_body().collect().await.unwrap().to_bytes();
            let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

            assert_eq!(json["success"], false);
            assert_eq!(json["version"], env!("CARGO_PKG_VERSION"));
            assert_eq!(json["error"], code);
            assert_eq!(json["totalQuota"], 10);
            assert_eq!(json["performedQueryCount"], 7);
        }
    }

    #[tokio::test]
    async fn into_response_non_quota_error_has_no_quota_fields() {
        use http_body_util::BodyExt;

        let response = OdisError::InvalidInput.into_response();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

        assert!(json.get("totalQuota").is_none());
        assert!(json.get("performedQueryCount").is_none());
    }

    async fn body(error: OdisError) -> String {
        use http_body_util::BodyExt;

        let bytes = error
            .into_response()
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes();
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    #[tokio::test]
    async fn failure_bodies_are_byte_exact() {
        let v = env!("CARGO_PKG_VERSION");
        assert_eq!(
            body(OdisError::InvalidInput).await,
            format!(
                r#"{{"error":"CELO_ODIS_WARN_01 BAD_INPUT Invalid input parameters","success":false,"version":"{v}"}}"#
            )
        );
        assert_eq!(
            body(OdisError::ExceededQuota {
                total_quota: 10,
                performed_query_count: 7
            })
            .await,
            format!(
                r#"{{"error":"CELO_ODIS_WARN_03 QUOTA Requester exceeded service query quota","performedQueryCount":7,"success":false,"totalQuota":10,"version":"{v}"}}"#
            )
        );
        assert_eq!(
            body(OdisError::SignatureComputationFailure {
                total_quota: 10,
                performed_query_count: 7
            })
            .await,
            format!(
                r#"{{"error":"CELO_ODIS_ERR_05 SIG_ERR Failed to compute BLS signature","performedQueryCount":7,"success":false,"totalQuota":10,"version":"{v}"}}"#
            )
        );
    }
}
