use std::time::Duration;

use metrics_exporter_prometheus::PrometheusHandle;

/// How often histogram samples are folded into buckets, the exporter's default.
const UPKEEP_INTERVAL: Duration = Duration::from_secs(5);

/// Runs the recorder's upkeep on an interval.
///
/// The recorder keeps every histogram sample in memory until it is folded into
/// buckets, which happens when `/metrics` is rendered or upkeep runs. Without
/// this task, memory grows with every request while nothing scrapes the
/// service. The exporter leaves this to the caller of `install_recorder`.
pub fn spawn_upkeep_task(handle: PrometheusHandle) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(UPKEEP_INTERVAL).await;
            handle.run_upkeep();
        }
    });
}
