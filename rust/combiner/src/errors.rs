//! The combiner's error answer.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;

/// An error answer: a status and one of the strings in `odis_common::errors`.
/// The body is the TS combiner's failure body; field order is the TS key order.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Failure {
    pub status: StatusCode,
    pub error: &'static str,
}

#[derive(Serialize)]
struct FailureBody {
    success: bool,
    version: &'static str,
    error: &'static str,
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        let body = FailureBody {
            success: false,
            version: env!("CARGO_PKG_VERSION"),
            error: self.error,
        };
        (self.status, Json(body)).into_response()
    }
}
