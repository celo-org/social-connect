//! Log output setup, and which responses the request trace layer logs as failures.

use std::fmt::Display;
use std::io;
use std::sync::{Arc, Mutex};

use axum::http::Response;
use tower_http::classify::{
    ClassifiedResponse, ClassifyResponse, NeverClassifyEos, ServerErrorsAsFailures,
    ServerErrorsFailureClass, SharedClassifier,
};
use tower_http::trace::TraceLayer;
use tracing::subscriber::DefaultGuard;
use tracing::{Level, Subscriber};
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::prelude::*;
use tracing_subscriber::registry::LookupSpan;
use tracing_subscriber::{EnvFilter, Layer};

use crate::config::LogFormat;

/// Installs the global log subscriber, writing to stdout in the given format.
///
/// `RUST_LOG` selects what is logged; without it the level is `info`.
pub fn init(format: LogFormat) {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let registry = tracing_subscriber::registry().with(filter);
    match format {
        LogFormat::Text => registry.with(tracing_subscriber::fmt::layer()).init(),
        LogFormat::Json => registry.with(json_layer(io::stdout)).init(),
    }
}

/// One JSON object per line with `timestamp`, `level`, `target`, `message` and
/// the event's own fields at the top level, so log collectors can filter on
/// them without unnesting. The enclosing span is kept; the full span list is
/// dropped because it repeats it.
fn json_layer<S, W>(writer: W) -> impl Layer<S>
where
    S: Subscriber + for<'a> LookupSpan<'a>,
    W: for<'a> MakeWriter<'a> + Send + Sync + 'static,
{
    tracing_subscriber::fmt::layer()
        .json()
        .flatten_event(true)
        .with_span_list(false)
        .with_writer(writer)
}

/// Put into a response's extensions by a handler whose 5xx status is the intended answer, such
/// as the 503 of an endpoint the service does not offer. The request trace layer then does not
/// log the response as a failure. Any client can ask for such an answer as often as it likes,
/// and an ERROR line for each would bury the failures an operator has to see.
#[derive(Clone, Copy, Debug)]
pub struct ExpectedServerError;

/// A 5xx response is a failure, as in tower-http's HTTP default, unless it carries
/// [`ExpectedServerError`].
#[derive(Clone, Copy, Debug)]
pub struct ServerErrorsUnlessExpected;

impl ClassifyResponse for ServerErrorsUnlessExpected {
    type FailureClass = ServerErrorsFailureClass;
    type ClassifyEos = NeverClassifyEos<ServerErrorsFailureClass>;

    fn classify_response<B>(
        self,
        response: &Response<B>,
    ) -> ClassifiedResponse<Self::FailureClass, Self::ClassifyEos> {
        if response.extensions().get::<ExpectedServerError>().is_some() {
            return ClassifiedResponse::Ready(Ok(()));
        }
        ServerErrorsAsFailures::new().classify_response(response)
    }

    fn classify_error<E>(self, error: &E) -> Self::FailureClass
    where
        E: Display + 'static,
    {
        ServerErrorsAsFailures::new().classify_error(error)
    }
}

/// The request trace layer of the signer and the combiner. It logs a failed response at ERROR
/// as "response failed" with the status, and requests and responses at DEBUG.
pub fn http_trace_layer() -> TraceLayer<SharedClassifier<ServerErrorsUnlessExpected>> {
    TraceLayer::new(SharedClassifier::new(ServerErrorsUnlessExpected))
}

/// Collects the log lines written while it is installed, so a test of either service can read
/// what a request logged. Not for use outside tests.
#[doc(hidden)]
#[derive(Clone, Default)]
pub struct LogCapture(Arc<Mutex<Vec<u8>>>);

impl LogCapture {
    /// Makes the capture the log subscriber of the current thread until the guard is dropped.
    /// It collects the lines at `level` and above, in the JSON format.
    pub fn install(&self, level: Level) -> DefaultGuard {
        let subscriber = tracing_subscriber::registry()
            .with(LevelFilter::from_level(level))
            .with(json_layer(self.clone()));
        tracing::subscriber::set_default(subscriber)
    }

    /// The collected lines, oldest first.
    pub fn lines(&self) -> Vec<serde_json::Value> {
        String::from_utf8(self.0.lock().unwrap().clone())
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    /// The level and the `endpoint` field of each line with this message.
    pub fn endpoints_logged(&self, message: &str) -> Vec<(String, String)> {
        let text = |line: &serde_json::Value, field: &str| {
            line[field].as_str().unwrap_or_default().to_owned()
        };
        self.lines()
            .iter()
            .filter(|line| line["message"] == message)
            .map(|line| (text(line, "level"), text(line, "endpoint")))
            .collect()
    }

    /// The `classification` of each response the request trace layer logged as failed, at ERROR.
    pub fn failed_responses(&self) -> Vec<String> {
        self.lines()
            .iter()
            .filter(|line| line["level"] == "ERROR" && line["message"] == "response failed")
            .map(|line| line["classification"].as_str().unwrap().to_owned())
            .collect()
    }
}

impl io::Write for LogCapture {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for LogCapture {
    type Writer = LogCapture;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::Router;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use axum::response::IntoResponse;
    use axum::routing::get;
    use tower::ServiceExt;

    #[test]
    fn json_lines_carry_level_message_and_fields_at_the_top_level() {
        let capture = LogCapture::default();
        {
            let _guard = capture.install(Level::TRACE);
            let span = tracing::info_span!("request", endpoint = "/sign");
            let _entered = span.enter();
            tracing::warn!(account = "0xabc", performed = 3, "quota exceeded");
        }

        let lines = capture.lines();
        assert_eq!(lines.len(), 1, "one event must give one line");
        let line = &lines[0];

        assert_eq!(line["level"], "WARN");
        assert_eq!(line["message"], "quota exceeded");
        assert_eq!(line["account"], "0xabc");
        assert_eq!(line["performed"], 3);
        assert_eq!(line["span"]["endpoint"], "/sign");
        assert!(line["timestamp"].is_string());
        assert!(line["target"].as_str().unwrap().ends_with("logging::tests"));
        assert!(line.get("spans").is_none());
        assert!(line.get("fields").is_none());
    }

    #[tokio::test]
    async fn only_unexpected_server_errors_are_logged_as_failed_responses() {
        let app = Router::new()
            .route("/ok", get(|| async { StatusCode::OK }))
            .route("/refused", get(|| async { StatusCode::FORBIDDEN }))
            .route(
                "/not-offered",
                get(|| async {
                    let mut response = StatusCode::SERVICE_UNAVAILABLE.into_response();
                    response.extensions_mut().insert(ExpectedServerError);
                    response
                }),
            )
            .route(
                "/unavailable",
                get(|| async { StatusCode::SERVICE_UNAVAILABLE }),
            )
            .route(
                "/broken",
                get(|| async { StatusCode::INTERNAL_SERVER_ERROR }),
            )
            .layer(http_trace_layer());

        let capture = LogCapture::default();
        let _guard = capture.install(Level::TRACE);

        for path in ["/ok", "/refused", "/not-offered", "/unavailable", "/broken"] {
            let request = Request::builder().uri(path).body(Body::empty()).unwrap();
            app.clone().oneshot(request).await.unwrap();
        }

        assert_eq!(
            capture.failed_responses(),
            [
                "Status code: 503 Service Unavailable",
                "Status code: 500 Internal Server Error"
            ]
        );
    }
}
