//! Reads an account's data encryption key (DEK) from the Accounts contract on
//! the full node.

use std::sync::Arc;
use std::time::{Duration, Instant};

use alloy::primitives::Address;
use async_trait::async_trait;
use metrics::{counter, histogram};
use moka::future::Cache;
use odis_common::errors::{FAILURE_TO_GET_DEK, FULL_NODE_ERROR};
use odis_common::full_node::{
    FullNode, FullNodeConfig, FullNodeError, IAccounts, accounts_address,
};
use tracing::warn;

use crate::config::Config;
use crate::metrics::{BLOCKCHAIN_ERRORS, ERRORS, FULL_NODE_LATENCY};

/// Value of the `code_segment` label of the full node latency histogram.
const CODE_SEGMENT: &str = "getDataEncryptionKey";

const CACHE_CAPACITY: u64 = 500;
const CACHE_TIME_TO_LIVE: Duration = Duration::from_secs(5);

#[async_trait]
pub trait DekLookup: Send + Sync {
    /// The account's DEK as lower-case hex without `0x`; empty when it has none.
    async fn dek(&self, account: Address) -> Result<String, DekLookupError>;
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum DekLookupError {
    #[error("the full node could not answer the DEK lookup: {0}")]
    FullNode(String),
    #[error("the DEK lookup ran past the full node timeout")]
    Timeout,
}

pub struct FullNodeDekLookup {
    full_node: FullNode,
    accounts: Address,
}

impl FullNodeDekLookup {
    pub fn new(config: &Config) -> Result<Self, FullNodeError> {
        // The TS combiner has no setting for the address, so only the chains it ships with
        // are served.
        let accounts = accounts_address(config.chain_id)
            .ok_or(FullNodeError::UnknownChain(config.chain_id))?;
        let full_node = FullNode::new(FullNodeConfig {
            url: config.blockchain_provider.clone(),
            api_key: config.blockchain_api_key.clone(),
            chain_id: config.chain_id,
            retry_count: config.full_node_retry_count,
            retry_delay: config.full_node_retry_delay,
            timeout: config.full_node_timeout,
        })?;
        Ok(Self {
            full_node,
            accounts,
        })
    }

    /// Fails unless the full node reports the configured chain ID. The chain ID
    /// selects the Accounts address, which holds no contract on another chain.
    pub async fn verify_chain_id(&self) -> Result<(), FullNodeError> {
        self.full_node.verify_chain_id().await
    }

    async fn read_dek(&self, account: Address) -> Result<String, DekLookupError> {
        let accounts = IAccounts::new(self.accounts, self.full_node.provider());
        let dek = self
            .full_node
            .with_retries(|| async {
                accounts
                    .getDataEncryptionKey(account)
                    .call()
                    .await
                    .map_err(|e| {
                        let error = self.full_node.redact(&e);
                        warn!(%error, %account, "failed to fetch DEK");
                        DekLookupError::FullNode(error)
                    })
            })
            .await
            .map_err(|_| {
                warn!(%account, "timed out fetching DEK");
                DekLookupError::Timeout
            })??;
        Ok(hex::encode(&dek))
    }
}

#[async_trait]
impl DekLookup for FullNodeDekLookup {
    async fn dek(&self, account: Address) -> Result<String, DekLookupError> {
        let started = Instant::now();
        let result = self.read_dek(account).await;
        histogram!(FULL_NODE_LATENCY, "code_segment" => CODE_SEGMENT)
            .record(started.elapsed().as_secs_f64());
        if result.is_err() {
            counter!(ERRORS, "endpoint" => "NA", "error_type" => FULL_NODE_ERROR).increment(1);
            counter!(BLOCKCHAIN_ERRORS, "endpoint" => "NA", "error_type" => FAILURE_TO_GET_DEK)
                .increment(1);
        }
        result
    }
}

/// Keeps a lookup's answers for 5 seconds. Failures are not kept.
pub struct CachingDekLookup {
    inner: Arc<dyn DekLookup>,
    cache: Cache<Address, String>,
}

impl CachingDekLookup {
    pub fn new(inner: Arc<dyn DekLookup>) -> Self {
        let cache = Cache::builder()
            .max_capacity(CACHE_CAPACITY)
            .time_to_live(CACHE_TIME_TO_LIVE)
            .build();
        Self { inner, cache }
    }
}

#[async_trait]
impl DekLookup for CachingDekLookup {
    async fn dek(&self, account: Address) -> Result<String, DekLookupError> {
        let inner = self.inner.clone();
        self.cache
            .try_get_with(account, async move { inner.dek(account).await })
            .await
            .map_err(|e| (*e).clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use crate::config::Config;
    use alloy::primitives::{Address, Bytes};
    use alloy::sol_types::SolCall;
    use async_trait::async_trait;
    use axum::http::HeaderMap;
    use odis_common::config::LogFormat;

    const SEPOLIA: u64 = 11142220;
    const MAINNET: u64 = 42220;

    /// What the stub full node answers to `eth_call`.
    #[derive(Clone)]
    enum CallReply {
        Dek(Vec<u8>),
        RpcError,
        Silent,
    }

    struct StubFullNode {
        url: String,
        eth_calls: Arc<AtomicU32>,
        headers: Arc<Mutex<Vec<HeaderMap>>>,
    }

    /// Starts a JSON-RPC server on a free local port. `chain_id` is the answer to
    /// `eth_chainId`; `None` leaves it unanswered.
    async fn spawn_full_node(chain_id: Option<u64>, reply: CallReply) -> StubFullNode {
        let eth_calls = Arc::new(AtomicU32::new(0));
        let headers = Arc::new(Mutex::new(Vec::new()));
        let (calls, seen) = (eth_calls.clone(), headers.clone());
        let app = axum::Router::new().fallback(
            move |request_headers: HeaderMap,
                  axum::Json(request): axum::Json<serde_json::Value>| {
                let (calls, seen, reply) = (calls.clone(), seen.clone(), reply.clone());
                async move {
                    seen.lock().unwrap().push(request_headers);
                    let id = request["id"].clone();
                    let result = match request["method"].as_str().unwrap() {
                        "eth_chainId" => match chain_id {
                            Some(chain_id) => format!("0x{chain_id:x}"),
                            None => std::future::pending().await,
                        },
                        "eth_call" => {
                            calls.fetch_add(1, Ordering::SeqCst);
                            match reply {
                                CallReply::Dek(dek) => format!(
                                    "0x{}",
                                    hex::encode(
                                        IAccounts::getDataEncryptionKeyCall::abi_encode_returns(
                                            &Bytes::from(dek)
                                        )
                                    )
                                ),
                                CallReply::RpcError => {
                                    return axum::Json(serde_json::json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "error": {"code": -32000, "message": "execution reverted"},
                                    }));
                                }
                                CallReply::Silent => std::future::pending().await,
                            }
                        }
                        other => panic!("unexpected method {other}"),
                    };
                    axum::Json(serde_json::json!({"jsonrpc": "2.0", "id": id, "result": result}))
                }
            },
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        StubFullNode {
            url,
            eth_calls,
            headers,
        }
    }

    fn config_for(url: &str) -> Config {
        Config {
            server_port: 0,
            service_name: "combiner-test".to_string(),
            signers: vec![],
            signer_timeout: Duration::from_secs(1),
            key_versions: vec![],
            current_key_version: 1,
            blockchain_provider: url.to_string(),
            blockchain_api_key: None,
            chain_id: SEPOLIA,
            full_node_timeout: Duration::from_secs(5),
            full_node_retry_count: 0,
            full_node_retry_delay: Duration::from_millis(1),
            log_format: LogFormat::Text,
        }
    }

    #[tokio::test]
    async fn dek_is_read_from_the_accounts_contract() {
        let dek: Vec<u8> = (0..33).collect();
        let node = spawn_full_node(Some(SEPOLIA), CallReply::Dek(dek.clone())).await;
        let lookup = FullNodeDekLookup::new(&config_for(&node.url)).unwrap();

        assert_eq!(lookup.dek(Address::ZERO).await, Ok(hex::encode(dek)));
    }

    #[tokio::test]
    async fn account_without_a_dek_reads_empty() {
        let node = spawn_full_node(Some(SEPOLIA), CallReply::Dek(vec![])).await;
        let lookup = FullNodeDekLookup::new(&config_for(&node.url)).unwrap();

        assert_eq!(lookup.dek(Address::ZERO).await, Ok(String::new()));
    }

    #[tokio::test]
    async fn lookup_makes_one_try_plus_the_retry_count() {
        let node = spawn_full_node(Some(SEPOLIA), CallReply::RpcError).await;
        let config = Config {
            full_node_retry_count: 2,
            ..config_for(&node.url)
        };
        let lookup = FullNodeDekLookup::new(&config).unwrap();

        let result = lookup.dek(Address::ZERO).await;

        assert!(
            matches!(result, Err(DekLookupError::FullNode(_))),
            "{result:?}"
        );
        assert_eq!(node.eth_calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn lookup_gives_up_at_the_full_node_timeout() {
        let node = spawn_full_node(Some(SEPOLIA), CallReply::Silent).await;
        let config = Config {
            full_node_timeout: Duration::from_millis(200),
            full_node_retry_count: 5,
            ..config_for(&node.url)
        };
        let lookup = FullNodeDekLookup::new(&config).unwrap();

        let started = Instant::now();
        let result = lookup.dek(Address::ZERO).await;

        assert_eq!(result, Err(DekLookupError::Timeout));
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[tokio::test]
    async fn chain_id_must_match() {
        let node = spawn_full_node(Some(MAINNET), CallReply::Silent).await;
        let lookup = FullNodeDekLookup::new(&config_for(&node.url)).unwrap();
        assert!(matches!(
            lookup.verify_chain_id().await,
            Err(FullNodeError::ChainIdMismatch {
                configured: SEPOLIA,
                full_node: MAINNET
            })
        ));

        let matching = spawn_full_node(Some(SEPOLIA), CallReply::Silent).await;
        let lookup = FullNodeDekLookup::new(&config_for(&matching.url)).unwrap();
        assert!(lookup.verify_chain_id().await.is_ok());

        let silent = spawn_full_node(None, CallReply::Silent).await;
        let config = Config {
            full_node_timeout: Duration::from_millis(200),
            ..config_for(&silent.url)
        };
        let lookup = FullNodeDekLookup::new(&config).unwrap();
        assert!(matches!(
            lookup.verify_chain_id().await,
            Err(FullNodeError::NoChainId)
        ));
    }

    #[tokio::test]
    async fn only_known_chains_are_served() {
        let config = Config {
            chain_id: 1,
            ..config_for("http://127.0.0.1:1")
        };
        assert!(matches!(
            FullNodeDekLookup::new(&config),
            Err(FullNodeError::UnknownChain(1))
        ));
    }

    /// Collects what `tracing` writes while a test runs.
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
    async fn provider_url_stays_out_of_errors_and_logs() {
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
            let lookup = FullNodeDekLookup::new(&config_for(&url)).unwrap();

            let capture = LogCapture::default();
            let subscriber = tracing_subscriber::fmt()
                .with_writer(capture.clone())
                .with_ansi(false)
                .finish();
            let _guard = tracing::subscriber::set_default(subscriber);

            let dek_error = lookup.dek(Address::ZERO).await.unwrap_err();
            let chain_error = lookup.verify_chain_id().await.unwrap_err();

            let logs = String::from_utf8(capture.0.lock().unwrap().clone()).unwrap();
            assert!(logs.contains("failed to fetch DEK"), "{logs}");
            assert!(
                logs.contains("failed to fetch the full node's chain ID"),
                "{logs}"
            );
            assert_eq!(logs.matches(error_text).count(), 2, "{logs}");
            for text in [dek_error.to_string(), chain_error.to_string(), logs] {
                assert!(!text.contains("SECRET-KEY-123"), "{text}");
                assert!(!text.contains("SECRET-QUERY-456"), "{text}");
            }
            assert!(matches!(dek_error, DekLookupError::FullNode(_)));
        }
    }

    #[tokio::test]
    async fn bad_url_or_api_key_is_refused() {
        let config = config_for("not a url");
        assert!(matches!(
            FullNodeDekLookup::new(&config),
            Err(FullNodeError::InvalidUrl)
        ));
        let config = Config {
            blockchain_api_key: Some("bad\nkey".to_string()),
            ..config_for("http://127.0.0.1:1")
        };
        assert!(matches!(
            FullNodeDekLookup::new(&config),
            Err(FullNodeError::InvalidApiKey)
        ));
    }

    #[tokio::test]
    async fn api_key_is_sent_in_the_apikey_header() {
        let node = spawn_full_node(Some(SEPOLIA), CallReply::Dek(vec![1])).await;

        let with_key = Config {
            blockchain_api_key: Some("forno-key".to_string()),
            ..config_for(&node.url)
        };
        FullNodeDekLookup::new(&with_key)
            .unwrap()
            .dek(Address::ZERO)
            .await
            .unwrap();
        FullNodeDekLookup::new(&config_for(&node.url))
            .unwrap()
            .dek(Address::ZERO)
            .await
            .unwrap();

        let seen = node.headers.lock().unwrap();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0].get("apiKey").unwrap(), "forno-key");
        assert!(seen[1].get("apiKey").is_none());
    }

    /// Counts calls and answers from a script: `true` for success.
    struct ScriptedLookup {
        calls: AtomicU32,
        fail_first: bool,
    }

    #[async_trait]
    impl DekLookup for ScriptedLookup {
        async fn dek(&self, _account: Address) -> Result<String, DekLookupError> {
            let call = self.calls.fetch_add(1, Ordering::SeqCst);
            if self.fail_first && call == 0 {
                Err(DekLookupError::Timeout)
            } else {
                Ok("abcd".to_string())
            }
        }
    }

    #[tokio::test]
    async fn cache_serves_repeats_and_forgets_failures() {
        let inner = Arc::new(ScriptedLookup {
            calls: AtomicU32::new(0),
            fail_first: false,
        });
        let cache = CachingDekLookup::new(inner.clone());
        assert_eq!(cache.dek(Address::ZERO).await, Ok("abcd".to_string()));
        assert_eq!(cache.dek(Address::ZERO).await, Ok("abcd".to_string()));
        assert_eq!(inner.calls.load(Ordering::SeqCst), 1);

        let inner = Arc::new(ScriptedLookup {
            calls: AtomicU32::new(0),
            fail_first: true,
        });
        let cache = CachingDekLookup::new(inner.clone());
        assert_eq!(cache.dek(Address::ZERO).await, Err(DekLookupError::Timeout));
        assert_eq!(cache.dek(Address::ZERO).await, Ok("abcd".to_string()));
        assert_eq!(inner.calls.load(Ordering::SeqCst), 2);
    }
}
