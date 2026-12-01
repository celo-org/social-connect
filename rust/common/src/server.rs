/// Largest request body read from the network, as the TS services'
/// `express.json({ limit: '0.2mb' })`.
pub const TRANSPORT_BODY_LIMIT_BYTES: usize = 209_715;

/// The most UTF-16 code units a request body may have, the TS services'
/// `REASONABLE_BODY_CHAR_LIMIT`.
pub const BODY_CHAR_LIMIT: usize = 16_000;

pub async fn shutdown_signal() {
    let ctrl_c = tokio::signal::ctrl_c();
    let mut sigterm = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        .expect("failed to register SIGTERM handler");

    tokio::select! {
        _ = ctrl_c => tracing::info!("received SIGINT, shutting down"),
        _ = sigterm.recv() => tracing::info!("received SIGTERM, shutting down"),
    }
}
