use odis_combiner::config::Config;
use odis_combiner::metrics;
use odis_combiner::server::build_router;
use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();

    let config = match Config::from_env() {
        Ok(config) => config,
        Err(error) => {
            // Logging starts only once the config names its format.
            eprintln!("failed to load config: {error}");
            std::process::exit(1);
        }
    };
    odis_common::logging::init(config.log_format);
    let port = config.server_port;

    let handle = metrics::install_recorder(&config.service_name)
        .expect("failed to install the metrics recorder");
    odis_common::metrics::spawn_upkeep_task(handle.clone());

    let app = match build_router(config, handle).await {
        Ok(app) => app,
        Err(error) => {
            tracing::error!("failed to build router: {error}");
            std::process::exit(1);
        }
    };

    let listener = TcpListener::bind(("0.0.0.0", port))
        .await
        .expect("failed to bind port");

    tracing::info!("ODIS combiner listening on port {port}");
    axum::serve(listener, app)
        .with_graceful_shutdown(odis_common::server::shutdown_signal())
        .await
        .expect("server error");
}
