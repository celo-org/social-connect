use axum::extract::FromRequestParts;
use axum::http::request::Parts;

/// Axum extractor for the `Authorization` header value.
#[derive(Debug)]
pub struct Authorization(pub Option<String>);

impl<S: Send + Sync> FromRequestParts<S> for Authorization {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let value = parts
            .headers
            .get("Authorization")
            .and_then(|v| v.to_str().ok())
            .map(String::from);
        Ok(Authorization(value))
    }
}
