use std::time::Duration;

use alloy::primitives::Address;
use async_trait::async_trait;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{ConnectOptions, PgPool};

use super::legacy_migration::{
    LegacyMigrationReport, ensure_legacy_data_imported, run_legacy_migration,
};
use super::{PnpRequestService, RecordOutcome, RecordedRequest};
use crate::errors::OdisError;

/// Read an account's used quota inside an open transaction. Absent accounts
/// have used nothing.
async fn read_used_quota(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    address: &str,
) -> Result<u32, OdisError> {
    let row: Option<(i32,)> = sqlx::query_as("SELECT num_lookups FROM accounts WHERE address = $1")
        .bind(address)
        .fetch_optional(&mut **tx)
        .await
        .map_err(|e| {
            tracing::error!("used quota lookup failed: {e}");
            OdisError::DatabaseError
        })?;
    Ok(row
        .map(|(n,)| u32::try_from(n).unwrap_or(u32::MAX))
        .unwrap_or(0))
}

/// How long the start keeps trying to reach the database.
const STARTUP_WAIT: Duration = Duration::from_secs(60);

/// The pause between two tries to reach the database at startup.
const STARTUP_RETRY_DELAY: Duration = Duration::from_secs(1);

/// Opens the pool, trying again while the database cannot be reached and
/// `startup_wait` has not passed. A failed host name lookup and a refused or
/// timed out connection count as not reached; any other error, such as a wrong
/// password, is returned at once. Each try takes up to `timeout`, within which
/// sqlx itself retries a refused connection.
async fn connect_at_startup(
    options: PgConnectOptions,
    timeout: Duration,
    startup_wait: Duration,
) -> Result<PgPool, sqlx::Error> {
    let deadline = tokio::time::Instant::now() + startup_wait;
    loop {
        let result = PgPoolOptions::new()
            .max_connections(10)
            .acquire_timeout(timeout)
            .connect_with(options.clone())
            .await;
        match result {
            Err(error @ (sqlx::Error::Io(_) | sqlx::Error::PoolTimedOut))
                if tokio::time::Instant::now() < deadline =>
            {
                tracing::warn!(%error, "Postgres is not reachable yet, trying again");
                tokio::time::sleep(STARTUP_RETRY_DELAY).await;
            }
            result => return result,
        }
    }
}

/// PostgreSQL-backed [`PnpRequestService`], using the same canonical
/// `requests`/`accounts` schema as the SQLite backend.
pub struct PostgresPnpRequestService {
    pool: PgPool,
    /// Connection settings without the statement timeout, for the legacy import.
    untimed_options: PgConnectOptions,
}

impl PostgresPnpRequestService {
    /// Connects and runs the schema migrations.
    ///
    /// `timeout` limits each statement and each wait for a free connection, as
    /// `DB_TIMEOUT` does in the TS signer. The server enforces the statement
    /// limit, so a stalled query is cancelled and its connection can be used
    /// again. A sign request keeps running after its caller has gone; without
    /// the limit, stalled queries would hold every connection of the pool.
    ///
    /// A database that cannot be reached is tried again for [`STARTUP_WAIT`]. After
    /// a node is lost, the signer can start before its database has an address or
    /// accepts connections.
    pub async fn new(url: &str, timeout: Duration) -> Result<Self, OdisError> {
        Self::new_waiting(url, timeout, STARTUP_WAIT).await
    }

    async fn new_waiting(
        url: &str,
        timeout: Duration,
        startup_wait: Duration,
    ) -> Result<Self, OdisError> {
        let untimed_options: PgConnectOptions = url.parse().map_err(|e| {
            tracing::error!("invalid Postgres URL: {e}");
            OdisError::DatabaseError
        })?;
        let options = untimed_options
            .clone()
            .options([("statement_timeout", timeout.as_millis().to_string())]);
        let pool = connect_at_startup(options, timeout, startup_wait)
            .await
            .map_err(|e| {
                tracing::error!("failed to connect to Postgres: {e}");
                OdisError::DatabaseError
            })?;

        sqlx::migrate!("./migrations/postgres")
            .run(&pool)
            .await
            .map_err(|e| {
                tracing::error!("failed to run Postgres migrations: {e}");
                OdisError::DatabaseError
            })?;

        Ok(Self {
            pool,
            untimed_options,
        })
    }

    /// Run the one-time legacy TS -> canonical data migration. Idempotent:
    /// guarded by a marker table so a completed import never re-runs.
    ///
    /// The import counts and reads whole tables and waits for a lock on the TS
    /// tables, either of which can take longer than the statement timeout, so
    /// it runs on its own connections without that limit.
    pub async fn run_legacy_migration(&self) -> Result<LegacyMigrationReport, OdisError> {
        // The import's statements are expected to be slow, and it logs its own
        // elapsed time, so sqlx's statement log, which warns about every
        // statement over a second, is off on these connections.
        let options = self.untimed_options.clone().disable_statement_logging();
        let pool = PgPoolOptions::new()
            .max_connections(2)
            .connect_with(options)
            .await
            .map_err(|e| {
                tracing::error!("failed to connect to Postgres for the legacy import: {e}");
                OdisError::DatabaseError
            })?;
        let report = run_legacy_migration(&pool).await;
        pool.close().await;
        report
    }

    /// Fails when the database holds TS signer tables that were never imported.
    pub async fn ensure_legacy_data_imported(&self) -> Result<(), OdisError> {
        ensure_legacy_data_imported(&self.pool).await
    }
}

#[async_trait]
impl PnpRequestService for PostgresPnpRequestService {
    async fn get_used_quota(&self, address: Address) -> Result<u32, OdisError> {
        let addr = address.to_string();
        let row: Option<(i32,)> =
            sqlx::query_as("SELECT num_lookups FROM accounts WHERE address = $1")
                .bind(&addr)
                .fetch_optional(&self.pool)
                .await
                .map_err(|e| {
                    tracing::error!("get_used_quota query failed: {e}");
                    OdisError::DatabaseError
                })?;
        Ok(row
            .map(|(n,)| u32::try_from(n).unwrap_or(u32::MAX))
            .unwrap_or(0))
    }

    async fn get_duplicate_request(
        &self,
        address: Address,
        blinded_query: &str,
    ) -> Result<Option<RecordedRequest>, OdisError> {
        let addr = address.to_string();
        let row: Option<(String, Option<i64>)> = sqlx::query_as(
            "SELECT signature, key_version FROM requests WHERE caller_address = $1 AND blinded_query = $2 LIMIT 1",
        )
        .bind(&addr)
        .bind(blinded_query)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| {
            tracing::error!("get_duplicate_request query failed: {e}");
            OdisError::DatabaseError
        })?;
        Ok(row.map(|(signature, key_version)| RecordedRequest {
            signature,
            key_version: key_version.and_then(|version| u32::try_from(version).ok()),
        }))
    }

    async fn record_request(
        &self,
        address: Address,
        blinded_query: &str,
        signature: &str,
        key_version: u32,
        total_quota: u32,
    ) -> Result<RecordOutcome, OdisError> {
        let addr = address.to_string();
        let quota = i32::try_from(total_quota).unwrap_or(i32::MAX);
        let mut tx = self.pool.begin().await.map_err(|e| {
            tracing::error!("failed to begin transaction: {e}");
            OdisError::DatabaseError
        })?;

        // Claim the (address, query) slot. A racing identical request blocks
        // here until this transaction resolves, then sees the conflict.
        let claimed = sqlx::query(
            "INSERT INTO requests (caller_address, blinded_query, signature, key_version) \
             VALUES ($1, $2, $3, $4) \
             ON CONFLICT (caller_address, blinded_query) DO NOTHING",
        )
        .bind(&addr)
        .bind(blinded_query)
        .bind(signature)
        .bind(i64::from(key_version))
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            tracing::error!("insert request failed: {e}");
            OdisError::DatabaseError
        })?
        .rows_affected()
            == 1;

        // The query is already on record and charged, under this or another
        // key version. The record stays as it is.
        if !claimed {
            let used = read_used_quota(&mut tx, &addr).await?;
            tx.commit().await.map_err(|e| {
                tracing::error!("failed to commit transaction: {e}");
                OdisError::DatabaseError
            })?;

            return Ok(RecordOutcome::Duplicate {
                performed_query_count: used,
            });
        }

        // Charge quota. `ON CONFLICT DO UPDATE ... WHERE` re-checks the bound
        // against the locked row, so concurrent requests serialize here instead
        // of both slipping past a stale read. No row comes back when the
        // account is already at its limit, or when the quota is zero and the
        // account has no row yet.
        let charged: Option<(i32,)> = sqlx::query_as(
            "INSERT INTO accounts (address, num_lookups) SELECT $1, 1 WHERE $2::int > 0 \
             ON CONFLICT (address) DO UPDATE SET num_lookups = accounts.num_lookups + 1 \
             WHERE accounts.num_lookups < $2::int \
             RETURNING num_lookups",
        )
        .bind(&addr)
        .bind(quota)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| {
            tracing::error!("upsert account failed: {e}");
            OdisError::DatabaseError
        })?;

        match charged {
            Some((num_lookups,)) => {
                tx.commit().await.map_err(|e| {
                    tracing::error!("failed to commit transaction: {e}");
                    OdisError::DatabaseError
                })?;
                Ok(RecordOutcome::Recorded {
                    performed_query_count: u32::try_from(num_lookups).unwrap_or(u32::MAX),
                })
            }
            None => {
                let used = read_used_quota(&mut tx, &addr).await?;
                // Discards the request row claimed above.
                tx.rollback().await.map_err(|e| {
                    tracing::error!("failed to roll back transaction: {e}");
                    OdisError::DatabaseError
                })?;
                Ok(RecordOutcome::QuotaExceeded {
                    performed_query_count: used,
                })
            }
        }
    }

    async fn delete_old_requests(&self, older_than_days: u64) -> Result<u64, OdisError> {
        let days = i32::try_from(older_than_days).unwrap_or(i32::MAX);
        let failed = |e: sqlx::Error| {
            tracing::error!("delete_old_requests failed: {e}");
            OdisError::DatabaseError
        };

        // Pruning a large table can take longer than the statement timeout, so
        // the limit is switched off for this transaction only.
        let mut tx = self.pool.begin().await.map_err(failed)?;
        sqlx::query("SET LOCAL statement_timeout = 0")
            .execute(&mut *tx)
            .await
            .map_err(failed)?;
        let result = sqlx::query(
            "DELETE FROM requests WHERE \"timestamp\" <= now() - make_interval(days => $1::int)",
        )
        .bind(days)
        .execute(&mut *tx)
        .await
        .map_err(failed)?;
        tx.commit().await.map_err(failed)?;
        Ok(result.rows_affected())
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use odis_common::logging::LogCapture;

    use super::*;

    /// After a node is lost, the signer can start before its database has an address, so the
    /// database's host name does not resolve yet. The start tries again until the startup wait is
    /// over, and then fails.
    #[tokio::test]
    async fn a_host_name_that_does_not_resolve_is_tried_until_the_startup_wait_is_over() {
        let capture = LogCapture::default();
        let guard = capture.install(tracing::Level::WARN);
        let wait = Duration::from_secs(2);

        let started = Instant::now();
        // A name under `.invalid` never resolves (RFC 6761).
        let result = PostgresPnpRequestService::new_waiting(
            "postgres://odis:odis@odis-database.invalid:5432/odis",
            Duration::from_secs(1),
            wait,
        )
        .await;
        let elapsed = started.elapsed();
        drop(guard);

        assert_eq!(result.err(), Some(OdisError::DatabaseError));
        assert!(
            elapsed >= wait && elapsed < wait + Duration::from_secs(3),
            "took {elapsed:?}"
        );
        let lines = capture.lines();
        let (last, retries) = lines.split_last().expect("nothing was logged");
        assert!(!retries.is_empty(), "tried only once: {lines:?}");
        for line in retries {
            assert_eq!(line["level"], "WARN", "{line}");
            assert_eq!(
                line["message"], "Postgres is not reachable yet, trying again",
                "{line}"
            );
        }
        assert_eq!(last["level"], "ERROR", "{last}");
        assert!(
            last["message"]
                .as_str()
                .unwrap()
                .starts_with("failed to connect to Postgres: error communicating with database: "),
            "{last}"
        );
    }
}
