//! The full node at `BLOCKCHAIN_PROVIDER`: its HTTP client, retries, timeout, chain ID check
//! and URL redaction, and the Accounts contract.

use std::future::Future;
use std::time::Duration;

use alloy::network::Ethereum;
use alloy::primitives::{Address, address};
use alloy::providers::{Provider, ProviderBuilder, RootProvider};
use alloy::sol;
use alloy::transports::http::reqwest;
use tracing::warn;

sol! {
    #[sol(rpc)]
    interface IAccounts {
        function getDataEncryptionKey(address account) external view returns (bytes);
    }
}

/// Celo Accounts contract on Celo mainnet.
pub const MAINNET_ACCOUNTS: Address = address!("0x7d21685C17607338b313a7174bAb6620baD0aaB7");
/// Celo Accounts contract on Celo Sepolia.
pub const SEPOLIA_ACCOUNTS: Address = address!("0x44957232699ca060B607E77083bDACD350d6b6d1");

/// The Accounts contract of a chain, for the chains ODIS runs on.
pub fn accounts_address(chain_id: u64) -> Option<Address> {
    match chain_id {
        42220 => Some(MAINNET_ACCOUNTS),
        11142220 => Some(SEPOLIA_ACCOUNTS),
        _ => None,
    }
}

/// Name of the header that carries the full node API key, as the TS signer and combiner send it.
const API_KEY_HEADER: &str = "apiKey";

/// Why the full node client cannot be built or does not fit the configuration.
#[derive(Debug, thiserror::Error)]
pub enum FullNodeError {
    #[error(
        "CHAIN_ID {0} is not supported: the Accounts contract address is known only for 42220 (Celo mainnet) and 11142220 (Celo Sepolia)"
    )]
    UnknownChain(u64),
    #[error("BLOCKCHAIN_PROVIDER is not a valid URL")]
    InvalidUrl,
    #[error("BLOCKCHAIN_API_KEY is not a valid HTTP header value")]
    InvalidApiKey,
    #[error("the HTTP client for full node calls could not be built: {0}")]
    Client(reqwest::Error),
    #[error("the full node at BLOCKCHAIN_PROVIDER did not report its chain ID")]
    NoChainId,
    #[error(
        "CHAIN_ID is {configured}, but the full node at BLOCKCHAIN_PROVIDER is on chain {full_node}"
    )]
    ChainIdMismatch { configured: u64, full_node: u64 },
}

/// Builds the HTTP client for full node requests. With an API key, every
/// request carries it in the `apiKey` header.
fn build_http_client(api_key: Option<&str>) -> Result<reqwest::Client, FullNodeError> {
    let mut headers = reqwest::header::HeaderMap::new();
    if let Some(api_key) = api_key {
        let mut value = reqwest::header::HeaderValue::from_str(api_key)
            .map_err(|_| FullNodeError::InvalidApiKey)?;
        // Keeps the key out of debug output of the header map.
        value.set_sensitive(true);
        headers.insert(API_KEY_HEADER, value);
    }
    reqwest::Client::builder()
        .default_headers(headers)
        .build()
        .map_err(FullNodeError::Client)
}

/// What a [`FullNode`] is built from.
pub struct FullNodeConfig {
    /// `BLOCKCHAIN_PROVIDER`, the full node's URL.
    pub url: String,
    /// `BLOCKCHAIN_API_KEY`, sent in the `apiKey` header when set.
    pub api_key: Option<String>,
    /// `CHAIN_ID`, the chain the full node must be on.
    pub chain_id: u64,
    /// Retries after a failed try.
    pub retry_count: u32,
    /// Wait before the first retry; each later wait is 1.5 times the one before.
    pub retry_delay: Duration,
    /// Limit for one lookup, all of its retries included. The startup chain ID check gives
    /// each of its tries this limit instead.
    pub timeout: Duration,
}

/// The full node at `BLOCKCHAIN_PROVIDER`, with the retries, timeout and URL
/// redaction that calls to it need.
pub struct FullNode {
    chain_id: u64,
    provider: RootProvider<Ethereum>,
    retry_count: u32,
    retry_delay: Duration,
    /// Limit for one lookup, all of its retries included, or for one try of
    /// [`FullNode::verify_chain_id`].
    timeout: Duration,
    /// Forms of `BLOCKCHAIN_PROVIDER` that error text must not carry: some
    /// providers put the API key in the URL. The error for a failed HTTP status
    /// holds the response body, and an error page can name the URL it was asked for.
    secrets: Vec<String>,
}

impl FullNode {
    /// Builds the HTTP client and the provider. Makes no call to the full node
    /// and accepts any chain ID. Fails with `InvalidUrl`, `InvalidApiKey` or `Client`.
    pub fn new(config: FullNodeConfig) -> Result<Self, FullNodeError> {
        let url: reqwest::Url = config.url.parse().map_err(|_| FullNodeError::InvalidUrl)?;
        // Longest first, so a full URL is replaced before the path inside it.
        let mut secrets = vec![config.url.clone(), url.to_string()];
        if url.path().len() > 1 {
            secrets.push(url.path().to_string());
        }
        // A URL that ends in `?` has an empty query, and replacing an empty string would put
        // the marker between every character.
        if let Some(query) = url.query().filter(|query| !query.is_empty()) {
            secrets.push(query.to_string());
        }
        let http_client = build_http_client(config.api_key.as_deref())?;
        let provider = ProviderBuilder::default().connect_reqwest(http_client, url);
        Ok(Self {
            chain_id: config.chain_id,
            provider,
            retry_count: config.retry_count,
            retry_delay: config.retry_delay,
            timeout: config.timeout,
            secrets,
        })
    }

    /// The provider for contract calls. Run each call through [`FullNode::with_retries`].
    pub fn provider(&self) -> &RootProvider<Ethereum> {
        &self.provider
    }

    /// The text of a full node error with the provider URL removed.
    pub fn redact(&self, error: &impl std::fmt::Display) -> String {
        let mut text = error.to_string();
        for secret in &self.secrets {
            text = text.replace(secret.as_str(), "<BLOCKCHAIN_PROVIDER>");
        }
        text
    }

    /// Fails unless the full node reports the configured chain ID: with `NoChainId` when no
    /// try succeeds, with `ChainIdMismatch` when it reports another chain. Each failed or
    /// timed-out try is logged.
    ///
    /// The services make this check once, at startup, where nobody waits for the answer. So
    /// each try gets the whole `timeout`, unlike the tries of [`FullNode::with_retries`]: a
    /// process that starts on a busy node can be slow itself, and one slow try must not use up
    /// the time of those after it.
    pub async fn verify_chain_id(&self) -> Result<(), FullNodeError> {
        let full_node = retry_with_backoff(self.retry_count, self.retry_delay, || async {
            match tokio::time::timeout(self.timeout, self.provider.get_chain_id()).await {
                Ok(Ok(chain_id)) => Ok(chain_id),
                Ok(Err(e)) => {
                    warn!(error = %self.redact(&e), "failed to fetch the full node's chain ID");
                    Err(())
                }
                Err(_) => {
                    warn!("timed out fetching the full node's chain ID");
                    Err(())
                }
            }
        })
        .await
        .map_err(|()| FullNodeError::NoChainId)?;
        if full_node != self.chain_id {
            return Err(FullNodeError::ChainIdMismatch {
                configured: self.chain_id,
                full_node,
            });
        }
        Ok(())
    }

    /// Runs `attempt` once and then up to `retry_count` more times with growing waits in
    /// between, until a try succeeds or `timeout` runs out. The outer error is the timeout;
    /// the inner result is that of the last try.
    pub async fn with_retries<T, E, F, Fut>(
        &self,
        attempt: F,
    ) -> Result<Result<T, E>, tokio::time::error::Elapsed>
    where
        F: FnMut() -> Fut,
        Fut: Future<Output = Result<T, E>>,
    {
        let tries = retry_with_backoff(self.retry_count, self.retry_delay, attempt);
        tokio::time::timeout(self.timeout, tries).await
    }
}

/// Retries an async operation with exponential backoff (1.5x multiplier).
async fn retry_with_backoff<F, Fut, T, E>(
    max_retries: u32,
    initial_delay: Duration,
    mut f: F,
) -> Result<T, E>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, E>>,
{
    let mut delay = initial_delay;
    let mut last_err = match f().await {
        Ok(val) => return Ok(val),
        Err(e) => e,
    };
    for _ in 0..max_retries {
        tokio::time::sleep(delay).await;
        delay = delay.mul_f64(1.5);
        match f().await {
            Ok(val) => return Ok(val),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logging::LogCapture;
    use serde_json::json;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicU32, Ordering};
    use tracing::Level;

    const SEPOLIA: u64 = 11142220;

    /// How the stub full node answers one request.
    #[derive(Clone, Copy)]
    enum Reply {
        /// Never answers.
        Hang,
        /// Answers with a JSON-RPC error.
        RpcError,
        /// Answers with this chain ID.
        ChainId(u64),
    }

    /// Starts a full node on a free local port that gives its n-th request the n-th reply, and
    /// every request after the last the last reply. Returns its URL and the number of requests
    /// it has received.
    async fn spawn_full_node(replies: Vec<Reply>) -> (String, Arc<AtomicU32>) {
        let received = Arc::new(AtomicU32::new(0));
        let counter = received.clone();
        let app = axum::Router::new().fallback(
            move |axum::Json(request): axum::Json<serde_json::Value>| {
                let n = counter.fetch_add(1, Ordering::SeqCst) as usize;
                let reply = replies[n.min(replies.len() - 1)];
                async move {
                    let mut answer = json!({ "jsonrpc": "2.0", "id": request["id"] });
                    match reply {
                        Reply::Hang => {
                            return std::future::pending::<axum::Json<serde_json::Value>>().await;
                        }
                        Reply::RpcError => {
                            answer["error"] = json!({ "code": -32000, "message": "stub failure" })
                        }
                        Reply::ChainId(chain_id) => {
                            answer["result"] = json!(format!("0x{chain_id:x}"))
                        }
                    }
                    axum::Json(answer)
                }
            },
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, received)
    }

    fn full_node(url: String, retry_count: u32, timeout: Duration) -> FullNode {
        FullNode::new(FullNodeConfig {
            url,
            api_key: None,
            chain_id: SEPOLIA,
            retry_count,
            retry_delay: Duration::from_millis(1),
            timeout,
        })
        .unwrap()
    }

    fn messages(capture: &LogCapture) -> Vec<String> {
        capture
            .lines()
            .iter()
            .map(|line| line["message"].as_str().unwrap().to_owned())
            .collect()
    }

    #[tokio::test]
    async fn each_startup_try_gets_the_whole_timeout() {
        let (url, received) =
            spawn_full_node(vec![Reply::Hang, Reply::RpcError, Reply::ChainId(SEPOLIA)]).await;
        let node = full_node(url, 2, Duration::from_millis(200));
        let capture = LogCapture::default();
        let _guard = capture.install(Level::WARN);

        assert!(matches!(node.verify_chain_id().await, Ok(())));

        assert_eq!(received.load(Ordering::SeqCst), 3);
        assert_eq!(
            messages(&capture),
            [
                "timed out fetching the full node's chain ID",
                "failed to fetch the full node's chain ID",
            ]
        );
    }

    #[tokio::test]
    async fn startup_check_fails_once_every_try_has_timed_out() {
        let (url, received) = spawn_full_node(vec![Reply::Hang]).await;
        let node = full_node(url, 2, Duration::from_millis(100));
        let capture = LogCapture::default();
        let _guard = capture.install(Level::WARN);

        assert!(matches!(
            node.verify_chain_id().await,
            Err(FullNodeError::NoChainId)
        ));

        assert_eq!(received.load(Ordering::SeqCst), 3);
        assert_eq!(
            messages(&capture),
            ["timed out fetching the full node's chain ID"; 3]
        );
    }

    #[test]
    fn redaction_skips_an_empty_query() {
        let url = "http://127.0.0.1:1/?";
        let lookup = FullNode::new(FullNodeConfig {
            url: url.to_string(),
            api_key: None,
            chain_id: 11142220,
            retry_count: 0,
            retry_delay: Duration::from_millis(1),
            timeout: Duration::from_secs(5),
        })
        .unwrap();

        assert_eq!(lookup.redact(&"connection refused"), "connection refused");
        assert_eq!(
            lookup.redact(&format!("error sending request for url ({url})")),
            "error sending request for url (<BLOCKCHAIN_PROVIDER>)"
        );
    }

    #[tokio::test]
    async fn retry_succeeds_first_try() {
        let result: Result<u32, &str> =
            retry_with_backoff(3, Duration::from_millis(1), || async { Ok(42) }).await;
        assert_eq!(result.unwrap(), 42);
    }

    #[tokio::test]
    async fn retry_succeeds_after_failures() {
        let attempts = AtomicU32::new(0);
        let result: Result<u32, &str> = retry_with_backoff(3, Duration::from_millis(1), || async {
            let n = attempts.fetch_add(1, Ordering::SeqCst);
            if n < 2 { Err("not yet") } else { Ok(99) }
        })
        .await;
        assert_eq!(result.unwrap(), 99);
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn retry_exhausts_all_attempts() {
        let attempts = AtomicU32::new(0);
        let result: Result<u32, &str> = retry_with_backoff(2, Duration::from_millis(1), || async {
            attempts.fetch_add(1, Ordering::SeqCst);
            Err("always fails")
        })
        .await;
        assert_eq!(result.unwrap_err(), "always fails");
        // 1 initial + 2 retries = 3 attempts
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
    }
}
