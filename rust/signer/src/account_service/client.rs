use std::time::Duration;

use alloy::primitives::{Address, U256, address};
use alloy::sol;
use async_trait::async_trait;
use odis_common::full_node::{
    FullNode, FullNodeConfig, FullNodeError, IAccounts, MAINNET_ACCOUNTS, SEPOLIA_ACCOUNTS,
};
use tracing::warn;

use super::{AccountService, PnpAccount};
use crate::config::Config;
use crate::errors::OdisError;

sol! {
    #[sol(rpc)]
    interface IOdisPayments {
        function totalPaidCUSD(address account) external view returns (uint256);
    }
}

/// Default contract addresses per chain ID.
struct ContractAddresses {
    /// Celo Accounts contract, used to look up data encryption keys (DEKs).
    accounts: Address,
    /// OdisPayments contract, used to look up total cUSD paid for quota.
    odis_payments: Address,
}

/// Returns default contract addresses for known chains.
/// Only mainnet and Celo Sepolia are supported.
fn default_contract_addresses(chain_id: u64) -> Option<ContractAddresses> {
    match chain_id {
        // Celo mainnet
        42220 => Some(ContractAddresses {
            accounts: MAINNET_ACCOUNTS,
            odis_payments: address!("0xae6b29f31b96e61dddc792f45fda4e4f0356d0cb"),
        }),
        // Celo Sepolia
        11142220 => Some(ContractAddresses {
            accounts: SEPOLIA_ACCOUNTS,
            odis_payments: address!("0x96AfaE75F12A759c1dFB364ce93548c3Bd242D58"),
        }),
        _ => None,
    }
}

pub struct ClientAccountService {
    full_node: FullNode,
    contracts: ContractAddresses,
    query_price_per_cusd: f64,
}

impl ClientAccountService {
    pub fn new(config: &Config) -> Result<Self, OdisError> {
        let provider_url = config.blockchain_provider.as_deref().ok_or_else(|| {
            warn!("BLOCKCHAIN_PROVIDER is required for on-chain account service");
            OdisError::FullNodeError
        })?;

        let defaults = default_contract_addresses(config.chain_id);
        let accounts = config
            .accounts_contract_address
            .or(defaults.as_ref().map(|d| d.accounts))
            .ok_or_else(|| {
                warn!(
                    chain_id = config.chain_id,
                    "no Accounts contract address configured"
                );
                OdisError::FullNodeError
            })?;
        let odis_payments = config
            .odis_payments_contract_address
            .or(defaults.as_ref().map(|d| d.odis_payments))
            .ok_or_else(|| {
                warn!(
                    chain_id = config.chain_id,
                    "no OdisPayments contract address configured"
                );
                OdisError::FullNodeError
            })?;

        let full_node = FullNode::new(FullNodeConfig {
            url: provider_url.to_string(),
            api_key: config.blockchain_api_key.clone(),
            chain_id: config.chain_id,
            retry_count: config.full_node_retry_count,
            retry_delay: Duration::from_millis(config.full_node_retry_delay_ms),
            // Limit for one contract lookup, all of its retries included, as in the TS
            // signer. A sign request keeps running after its caller has gone, so a full
            // node that never answers must not hold it for long.
            timeout: Duration::from_millis(config.full_node_timeout_ms),
        })
        .map_err(|error| {
            match error {
                FullNodeError::InvalidUrl => warn!("invalid BLOCKCHAIN_PROVIDER URL"),
                FullNodeError::InvalidApiKey => {
                    warn!("BLOCKCHAIN_API_KEY is not a valid HTTP header value")
                }
                FullNodeError::Client(e) => {
                    warn!(error = %e, "failed to build full node HTTP client")
                }
                other => warn!(error = %other, "failed to build full node HTTP client"),
            }
            OdisError::FullNodeError
        })?;

        Ok(Self {
            full_node,
            contracts: ContractAddresses {
                accounts,
                odis_payments,
            },
            query_price_per_cusd: config.query_price_per_cusd,
        })
    }

    /// Fails unless the full node reports the configured chain ID.
    ///
    /// The chain ID selects the contract addresses. On another chain those
    /// addresses hold no contract and every lookup would fail, so the signer
    /// checks this once at startup. A full node that does not answer fails the
    /// check too.
    pub async fn verify_chain_id(&self) -> Result<(), OdisError> {
        self.full_node.verify_chain_id().await.map_err(|error| {
            if let FullNodeError::ChainIdMismatch {
                configured,
                full_node,
            } = error
            {
                tracing::error!(
                    configured,
                    full_node,
                    "CHAIN_ID does not match the chain of the full node at BLOCKCHAIN_PROVIDER"
                );
            }
            OdisError::FullNodeError
        })
    }

    async fn get_dek(&self, address: Address) -> Result<String, OdisError> {
        let accounts = IAccounts::new(self.contracts.accounts, self.full_node.provider());

        let dek_bytes = self
            .full_node
            .with_retries(|| async {
                let result = accounts.getDataEncryptionKey(address).call().await;
                result.map(|r| r.0).map_err(|e| {
                    warn!(error = %self.full_node.redact(&e), %address, "failed to fetch DEK");
                    OdisError::FailureToGetDek
                })
            })
            .await
            .map_err(|_| {
                warn!(%address, "timed out fetching DEK");
                OdisError::FailureToGetDek
            })??;

        Ok(hex::encode(&dek_bytes))
    }

    async fn get_total_quota(&self, address: Address) -> Result<u32, OdisError> {
        let payments = IOdisPayments::new(self.contracts.odis_payments, self.full_node.provider());

        let total_paid = self
            .full_node
            .with_retries(|| async {
                let result = payments.totalPaidCUSD(address).call().await;
                result.map_err(|e| {
                    warn!(error = %self.full_node.redact(&e), %address, "failed to fetch total paid");
                    OdisError::FailureToGetTotalQuota
                })
            })
            .await
            .map_err(|_| {
                warn!(%address, "timed out fetching total paid");
                OdisError::FailureToGetTotalQuota
            })??;

        Ok(calculate_quota(total_paid, self.query_price_per_cusd))
    }
}

#[async_trait]
impl AccountService for ClientAccountService {
    async fn get_account(&self, address: Address) -> Result<PnpAccount, OdisError> {
        // Both lookups run at once. The TS signer reads the DEK first, so when
        // both fail, the DEK error is the one to report.
        let (dek, total_quota) = tokio::join!(self.get_dek(address), self.get_total_quota(address));
        let (dek, total_quota) = (dek?, total_quota?);

        Ok(PnpAccount {
            address,
            dek,
            pnp_total_quota: total_quota,
        })
    }
}

/// Calculate quota from total paid amount (in wei) and price per query (in cUSD).
///
/// Formula: `floor(total_paid_wei / (query_price_per_cusd * 1e18))`
fn calculate_quota(total_paid_wei: U256, query_price_per_cusd: f64) -> u32 {
    let divisor_f64 = query_price_per_cusd * 1e18;
    if divisor_f64 <= 0.0 {
        return 0;
    }
    let divisor = U256::from(divisor_f64 as u128);
    if divisor.is_zero() {
        return 0;
    }
    let quota = total_paid_wei / divisor;
    // Saturate to u32::MAX if the quota exceeds u32 range
    quota.try_into().unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{DatabaseConfig, KeystoreType};
    use alloy::primitives::U256;
    use axum::http::HeaderMap;
    use odis_common::config::LogFormat;
    use std::sync::{Arc, Mutex};

    /// Chain ID that the local full node reports.
    const NODE_CHAIN_ID: u64 = 11142220;

    /// Starts a JSON-RPC server on a free local port that answers `eth_chainId`
    /// with `NODE_CHAIN_ID` and every other call with 1 cUSD (1e18), and records
    /// the headers of each request it receives.
    async fn spawn_full_node() -> (String, Arc<Mutex<Vec<HeaderMap>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let recorder = seen.clone();
        let app = axum::Router::new().fallback(
            move |headers: HeaderMap, axum::Json(request): axum::Json<serde_json::Value>| {
                let recorder = recorder.clone();
                async move {
                    recorder.lock().unwrap().push(headers);
                    let result = if request["method"] == "eth_chainId" {
                        format!("0x{NODE_CHAIN_ID:x}")
                    } else {
                        format!("0x{:064x}", 1_000_000_000_000_000_000u128)
                    };
                    axum::Json(serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": request["id"],
                        "result": result,
                    }))
                }
            },
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, seen)
    }

    fn config_for(provider_url: String, api_key: Option<&str>) -> Config {
        Config {
            server_port: 0,
            keystore_type: KeystoreType::Mock,
            pnp_key_name_base: "phoneNumberPrivacy".to_string(),
            pnp_latest_key_version: 1,
            database: DatabaseConfig::Sqlite {
                path: ":memory:".to_string(),
            },
            migrate_legacy_data: false,
            db_timeout_ms: 1000,
            blockchain_provider: Some(provider_url),
            blockchain_api_key: api_key.map(String::from),
            chain_id: 11142220,
            accounts_contract_address: None,
            odis_payments_contract_address: None,
            full_node_retry_count: 0,
            full_node_retry_delay_ms: 1,
            full_node_timeout_ms: 1000,
            timeout_ms: 5000,
            query_price_per_cusd: 0.001,
            google_project_id: None,
            request_pruning_days: 7,
            request_pruning_interval_secs: 86400,
            log_format: LogFormat::Text,
        }
    }

    #[tokio::test]
    async fn api_key_is_sent_to_the_full_node_only_when_configured() {
        let (url, seen) = spawn_full_node().await;

        let with_key = ClientAccountService::new(&config_for(url.clone(), Some("forno-key")))
            .expect("client with API key");
        assert_eq!(with_key.get_total_quota(Address::ZERO).await, Ok(1000));

        let without_key =
            ClientAccountService::new(&config_for(url, None)).expect("client without API key");
        assert_eq!(without_key.get_total_quota(Address::ZERO).await, Ok(1000));

        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0].get("apiKey").unwrap(), "forno-key");
        assert!(seen[1].get("apiKey").is_none());
    }

    /// Starts a server on a free local port that accepts requests and never answers.
    async fn spawn_silent_full_node() -> String {
        let app = axum::Router::new().fallback(std::future::pending::<()>);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    }

    #[tokio::test]
    async fn chain_id_check_passes_only_for_the_full_nodes_chain() {
        let (url, _seen) = spawn_full_node().await;

        let matching = ClientAccountService::new(&config_for(url.clone(), None)).unwrap();
        assert_eq!(matching.verify_chain_id().await, Ok(()));

        // Mainnet is configured, but the full node is on Celo Sepolia.
        let config = Config {
            chain_id: 42220,
            ..config_for(url, None)
        };
        let mismatched = ClientAccountService::new(&config).unwrap();
        assert_eq!(
            mismatched.verify_chain_id().await,
            Err(OdisError::FullNodeError)
        );

        let config = Config {
            full_node_timeout_ms: 100,
            ..config_for(spawn_silent_full_node().await, None)
        };
        let unanswered = ClientAccountService::new(&config).unwrap();
        assert_eq!(
            unanswered.verify_chain_id().await,
            Err(OdisError::FullNodeError)
        );
    }

    #[derive(Clone, Default)]
    struct LogCapture(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for LogCapture {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for LogCapture {
        type Writer = LogCapture;
        fn make_writer(&'a self) -> Self::Writer {
            self.clone()
        }
    }

    impl LogCapture {
        /// Captures this thread's log lines until the guard is dropped.
        fn install(&self) -> tracing::subscriber::DefaultGuard {
            let subscriber = tracing_subscriber::fmt()
                .with_writer(self.clone())
                .with_ansi(false)
                .finish();
            tracing::subscriber::set_default(subscriber)
        }

        fn text(&self) -> String {
            String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
        }
    }

    /// Starts a server on a free local port that answers every request with 404 and a page that
    /// names the path and query it was asked for, as many web servers and proxies do.
    async fn spawn_echoing_server() -> String {
        let app = axum::Router::new().fallback(|uri: axum::http::Uri| async move {
            let page = format!("{uri} was not found");
            (axum::http::StatusCode::NOT_FOUND, page)
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    }

    #[tokio::test]
    async fn provider_url_stays_out_of_full_node_logs() {
        // Nothing listens on a closed port, so sending fails. The echoing server's page is part
        // of the error text, and the page names the URL.
        let closed_port = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", listener.local_addr().unwrap())
        };
        let cases = [
            (closed_port, "error sending request"),
            (
                spawn_echoing_server().await,
                "<BLOCKCHAIN_PROVIDER>?<BLOCKCHAIN_PROVIDER> was not found",
            ),
        ];
        for (server, error_text) in cases {
            let url = format!("{server}/v3/SECRET-KEY-123?key=SECRET-QUERY-456");
            let service = ClientAccountService::new(&config_for(url, None)).unwrap();
            let capture = LogCapture::default();
            let _guard = capture.install();

            assert_eq!(
                service.get_dek(Address::ZERO).await,
                Err(OdisError::FailureToGetDek)
            );
            assert_eq!(
                service.get_total_quota(Address::ZERO).await,
                Err(OdisError::FailureToGetTotalQuota)
            );
            assert_eq!(
                service.verify_chain_id().await,
                Err(OdisError::FullNodeError)
            );

            let logs = capture.text();
            for message in [
                "failed to fetch DEK",
                "failed to fetch total paid",
                "failed to fetch the full node's chain ID",
            ] {
                assert!(logs.contains(message), "{logs}");
            }
            assert_eq!(logs.matches(error_text).count(), 3, "{logs}");
            assert!(!logs.contains("SECRET-KEY-123"), "{logs}");
            assert!(!logs.contains("SECRET-QUERY-456"), "{logs}");
        }
    }

    #[tokio::test]
    async fn chain_id_mismatch_is_logged_with_both_chains() {
        let (url, _seen) = spawn_full_node().await;
        let config = Config {
            chain_id: 42220,
            ..config_for(url, None)
        };
        let capture = LogCapture::default();
        let _guard = capture.install();

        assert_eq!(
            ClientAccountService::new(&config)
                .unwrap()
                .verify_chain_id()
                .await,
            Err(OdisError::FullNodeError)
        );

        let logs = capture.text();
        assert!(
            logs.contains(
                "CHAIN_ID does not match the chain of the full node at BLOCKCHAIN_PROVIDER"
            ),
            "{logs}"
        );
        assert!(
            logs.contains("configured=42220") && logs.contains("full_node=11142220"),
            "{logs}"
        );
    }

    #[tokio::test]
    async fn lookup_fails_after_the_timeout_when_the_full_node_never_answers() {
        let url = spawn_silent_full_node().await;

        // Retries are on, to show that the limit covers them too.
        let config = Config {
            full_node_timeout_ms: 100,
            full_node_retry_count: 5,
            ..config_for(url, None)
        };
        let service = ClientAccountService::new(&config).unwrap();

        let started = std::time::Instant::now();
        let result = service.get_account(Address::ZERO).await;

        // Both lookups fail; the DEK error is reported, as by the TS signer.
        assert_eq!(result.err(), Some(OdisError::FailureToGetDek));
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn api_key_that_is_not_a_valid_header_value_is_rejected() {
        let config = config_for("http://localhost:8545".to_string(), Some("bad\nkey"));
        assert!(matches!(
            ClientAccountService::new(&config),
            Err(OdisError::FullNodeError)
        ));
    }

    #[test]
    fn default_contract_addresses_by_chain() {
        // Mainnet
        let mainnet = default_contract_addresses(42220).unwrap();
        assert_eq!(
            mainnet.accounts,
            address!("0x7d21685C17607338b313a7174bAb6620baD0aaB7")
        );
        assert_eq!(
            mainnet.odis_payments,
            address!("0xae6b29f31b96e61dddc792f45fda4e4f0356d0cb")
        );

        // Celo Sepolia
        let sepolia = default_contract_addresses(11142220).unwrap();
        assert_eq!(
            sepolia.accounts,
            address!("0x44957232699ca060B607E77083bDACD350d6b6d1")
        );
        assert_eq!(
            sepolia.odis_payments,
            address!("0x96AfaE75F12A759c1dFB364ce93548c3Bd242D58")
        );

        // Unknown chain
        assert!(default_contract_addresses(99999).is_none());
    }

    #[test]
    fn calculate_quota_from_payments() {
        // Zero payment
        assert_eq!(calculate_quota(U256::ZERO, 0.001), 0);

        // Exactly 1 query: 0.001 cUSD = 1e15 wei
        assert_eq!(
            calculate_quota(U256::from(1_000_000_000_000_000u128), 0.001),
            1
        );

        // 1.5 queries floors to 1
        assert_eq!(
            calculate_quota(U256::from(1_500_000_000_000_000u128), 0.001),
            1
        );

        // 1 cUSD = 1e18 wei at 0.001 cUSD/query = 1000 queries
        assert_eq!(
            calculate_quota(U256::from(1_000_000_000_000_000_000u128), 0.001),
            1000
        );

        // The TS signer's other test vectors: 1 wei and 1.56 cUSD.
        assert_eq!(calculate_quota(U256::from(1u64), 0.001), 0);
        assert_eq!(
            calculate_quota(U256::from(1_560_000_000_000_000_000u128), 0.001),
            1560
        );

        // More than fits in 32 bits stops at the maximum. That needs one
        // account to pay over 4.29 million cUSD.
        assert_eq!(
            calculate_quota(U256::from(123_456_789u128 * 10u128.pow(18)), 0.001),
            u32::MAX
        );

        // Edge cases: zero and negative price
        assert_eq!(calculate_quota(U256::from(1_000u64), 0.0), 0);
        assert_eq!(calculate_quota(U256::from(1_000u64), -1.0), 0);
    }
}
