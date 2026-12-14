# Rust signer changelog

Changes an operator sees when moving from the TS signer (`odis-signer-4.0.6:apps/signer`) to the
Rust signer.

## Security updates

- Upgrade `serde_json` from 1.0.154 to 1.0.157, fixing RUSTSEC-2026-0649 (RawValue
  validation bypass), RUSTSEC-2026-0650 (stack overflow while parsing nested RawValue)
  and RUSTSEC-2026-0659 (boolean map-key error handling). Rebuild the signer image to
  include the fixes. No attack path was identified through the signer's public request
  parser, which deserializes into typed request structs without `Value` or `RawValue`
  fields. The identified response-parsing attack path affects the combiner and requires
  a compromised or malicious configured signer; it is not a public-client-only attack.

## Migrating a deployment

A manifest written for the TS signer needs these changes before it can run the Rust signer. The
sections below give the details.

| Variable              | Change                                                                       |
| --------------------- | ---------------------------------------------------------------------------- |
| `DATABASE_URL`        | Add. It replaces the `DB_*` variables, which must be removed.                |
| `MIGRATE_LEGACY_DATA` | Set to `true` for the first start against the TS signer's Postgres database. |
| `CHAIN_ID`            | Set explicitly. The default is Celo Sepolia (`11142220`).                    |
| `LOG_FORMAT`          | Set to `json` or `text`. `stackdriver` and `human` stop the signer.          |
| `KEYSTORE_TYPE`       | Must be `GoogleSecretManager` (or `Mock` for development).                   |

`MIGRATE_LEGACY_DATA=true` imports the TS signer's `accountsOnChain` and `requestsOnChain` tables
into the Rust signer's own tables, once. Without it the Rust signer refuses to start on a database
that holds those tables, because every account's used quota would read zero. Once the import has
run, the variable can be removed. The import does not pick up what a TS signer writes afterwards, and
the TS signer does not see what the Rust signer records, so stop the TS signer before the first start
and do not switch back without accepting that loss.

While it runs, the import locks the two TS tables against writes. A TS signer that is still running
cannot record requests then: each write waits for the lock until the TS signer's `DB_TIMEOUT`
passes, and the sign request fails. Only replays and quota queries, which do not write, still
succeed. Stopping the TS signer first is still required, because what it writes after the import is
not imported. The lock needs the `UPDATE`, `DELETE` or `TRUNCATE` privilege on those
tables, which the role that created them has. The import also creates a temporary table, so the
database role needs the `TEMPORARY` privilege on the database, which Postgres grants to every role
by default.

Request rows without a stored signature, which the TS signer wrote before August 2023, are not
imported. The import logs their number as `requests_skipped_null_signature`. A replay of such a
request is charged as a new one. The TS signer prunes requests older than 7 days by default, so the
number is normally 0.

The TS signer kept one row for each spelling of an address, so an account that sent both
`0xabc…` and `0xABC…` has its used quota split over two rows. The import stores every address in
checksummed form and adds the counts together. The sum is the true number of charged queries, so
such an account can show a higher used quota after the switch than a TS signer reported.

The TS image ships a `.env` file that sets `CHAIN_ID=42220`. The Rust image ships none, so a mainnet
manifest that never set `CHAIN_ID` must set it now. The chain ID selects the contract addresses for
keys and quota. At startup the signer asks the full node for its chain ID and refuses to start if it
differs from `CHAIN_ID`, or if the full node does not answer. Each try of this check may take
`FULL_NODE_TIMEOUT_MS`, and a failed try is retried up to `FULL_NODE_RETRY_COUNT` times, so with the
defaults a full node that never answers stops the start after about 7.3 s: six tries of 1 s and the
waits between them. A lookup while the signer serves requests gets `FULL_NODE_TIMEOUT_MS` for all of
its tries together.

`DATABASE_URL` without an `sslmode` parameter uses TLS only if the server offers it and does not
verify the certificate. Add `?sslmode=verify-full` to get what `DB_USE_SSL=true` gave the TS signer.

These TS variables are not read. Replace the ones you set:

| TS variable                                                             | Rust signer                                                                            |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `RETRY_COUNT`                                                           | `FULL_NODE_RETRY_COUNT`: retries after the first try, where TS counted all tries       |
| `RETRY_DELAY_IN_MS`                                                     | `FULL_NODE_RETRY_DELAY_MS`                                                             |
| `TIMEOUT_MS`                                                            | `FULL_NODE_TIMEOUT_MS`, same default of 1000                                           |
| `REQUEST_PRUNNING_DAYS`                                                 | `REQUEST_PRUNING_DAYS`                                                                 |
| `REQUEST_PRUNNING_AT_SERVER_START`, `REQUEST_PRUNNING_JOB_CRON_PATTERN` | `REQUEST_PRUNING_INTERVAL_SECS`: prunes at every start, then on this interval          |
| `SERVER_SSL_KEY_PATH`, `SERVER_SSL_CERT_PATH`                           | None. The signer serves plain HTTP; terminate TLS in front of it.                      |
| `PHONE_NUMBER_PRIVACY_API_ENABLED`                                      | None. The PNP endpoints are always on, also when this is `false`.                      |
| `DOMAINS_API_ENABLED` and the `DOMAINS_*` key variables                 | None. The domain endpoints return 503.                                                 |
| `KEYSTORE_AZURE_*`, `KEYSTORE_AWS_*`                                    | None. Only Google Secret Manager is supported.                                         |
| `SHOULD_MOCK_ACCOUNT_SERVICE`, `SHOULD_MOCK_REQUEST_SERVICE`            | None. There are no mock services to switch to; set to `true`, either stops the signer. |
| `TRACER_ENDPOINT`, `TRACING_SERVICE_NAME`                               | None. The signer exports no traces.                                                    |

`SERVER_PORT`, `PHONE_NUMBER_PRIVACY_KEY_NAME_BASE`,
`PHONE_NUMBER_PRIVACY_LATEST_KEY_VERSION`, `KEYSTORE_GOOGLE_PROJECT_ID`, `BLOCKCHAIN_PROVIDER`,
`BLOCKCHAIN_API_KEY`, `ODIS_SIGNER_TIMEOUT`, `DB_TIMEOUT` and `QUERY_PRICE_PER_CUSD` keep their names and
meaning.

The TS signer answered `/sign` and `/quotaStatus` with 503 `CELO_ODIS_WARN_13` unless
`PHONE_NUMBER_PRIVACY_API_ENABLED` was `true`. The Rust signer has no such switch: a running signer
serves both endpoints. To take a signer out of service, stop it or remove it from the combiner's
signer list.

`DOMAINS_API_ENABLED` is not read either. The domain endpoints `/domain/sign`, `/domain/quotaStatus`
and `/domain/disable` answer 503 `CELO_ODIS_WARN_13` whatever its value, as a TS signer does with
`DOMAINS_API_ENABLED=false`. A deployment that serves domain requests cannot move to the Rust signer.

A response with a 5xx status is logged at ERROR as `response failed`, with the status in
`classification`. The 503 of a domain endpoint is not: it is the intended answer, and any client
can ask for it. It is logged at INFO, with the `WARN_13` text as the message and the route in
`endpoint`. The `responses` counter still counts the 503, so an alert on the rate of 5xx responses
must leave it out. Leave out only that status, so another 5xx of a domain endpoint still counts:
`rate(responses{status_code=~"5.."}[5m]) unless rate(responses{endpoint=~"/domain/.*",status_code="503"}[5m])`.

Code the signer shares with the combiner logs under the target `odis_common`. A `RUST_LOG` filter by
crate needs both, as in `RUST_LOG=odis_signer=debug,odis_common=debug`.

Values are read more strictly than by the TS signer. A boolean must be `true` or `false`; the TS
signer read anything else, such as `1`, as false. A number or boolean set to an empty string stops
the signer, where the TS signer fell back to its default.

The signer does not close idle connections; the TS signer closed a socket after 6 seconds without
data. A signer that can be reached from outside its cluster needs a proxy or load balancer in front
that enforces an idle timeout.

The signer speaks HTTP/1.1 only, as the TS signer does. A connection that opens with HTTP/2 without
TLS (h2c) is closed without an answer, where the TS signer answers 400 before closing it.

Full node lookups go through the proxy that `HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY` names (or its
lower-case form), except to hosts that `NO_PROXY` lists. With `REQUEST_METHOD` set, `HTTP_PROXY` is
ignored, as in CGI. The signer reads the variables once, at startup. The TS signer's full node
client uses Node's `fetch`, which reads them only with `NODE_USE_ENV_PROXY=1`, and neither the TS
image nor its `.env` sets that. A deployment that sets a proxy variable for other reasons must list
the full node in `NO_PROXY`.

## Metrics

Label names are snake_case, the Prometheus convention. The TS signer used camelCase for two
labels, so alert rules and dashboard queries that filter on them must be updated before a Rust
signer takes traffic. A query that should cover both signers during a mixed rollout has to match
both label names.

| Metric              | TS signer label | Rust signer label |
| ------------------- | --------------- | ----------------- |
| `responses`         | `statusCode`    | `status_code`     |
| `full_node_latency` | `codeSegment`   | `code_segment`    |

A query such as `responses{statusCode=~"5.."}` returns nothing for a Rust signer, and a filter
such as `statusCode!="200"` matches every Rust response, because the label is absent.

`full_node_latency` also has a different label value. The TS signer records one sample for each
contract call, labelled `getDataEncryptionKey` or `getOnChainOdisPayments`. The Rust signer
records one sample per account lookup, labelled `getAccount`, which covers both calls.

Other label values keep the TS signer's spelling, such as `operation="insertRequest"`, so one query
covers both signers. `db_ops_instrumentation` has no `incrementQueryCount` or `getAccountExists`
series: the Rust signer records a request and charges its quota in one transaction, measured as
`insertRequest`.

Two error counters differ:

- `errors_caught_in_endpoint_handler` counts handler panics only. The TS signer also counted full
  node and database failures there; in the Rust signer those show in `blockchain_errors`,
  `database_errors` and `responses`.
- `errors_thrown_after_response_sent` does not exist. A Rust handler returns its response, so it
  cannot fail after sending one.

## Database configuration

The database is set with one variable, `DATABASE_URL` (`postgres://user:password@host:5432/database`
or `sqlite:path`). The TS signer's `DB_TYPE`, `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`,
`DB_DATABASE` and `DB_USE_SSL` are not read.

`DB_TIMEOUT` is read and means what it meant in the TS signer: the limit in milliseconds for one
statement, default 1000. On Postgres the server enforces it, and it also limits the wait for a free
connection. On SQLite it is the wait for a lock. Pruning and the legacy import are not limited.

At startup the signer waits up to 60 s for a Postgres database it cannot reach: a host name that
does not resolve, or a connection that is refused or times out. It tries again every second and logs
each failed try at WARN as `Postgres is not reachable yet, trying again`. After a node is lost, the
signer can start before its database has an address. Any other error, such as a wrong password,
stops the signer at once with `failed to connect to Postgres`, as does a database still unreachable
after 60 s. A database that never answers stops the start after at most 61 s plus `DB_TIMEOUT`,
so a startup probe must allow that long.

Three cases stop the signer at startup, so a manifest written for the TS signer cannot start it on an
empty database:

- `DB_HOST` or `DB_TYPE` is set and `DATABASE_URL` is not.
- The key store is not `Mock` and the database is in-memory SQLite, which is the default when
  neither `DATABASE_URL` nor `DB_PATH` is set.
- The Postgres database holds the TS signer's tables (`accountsOnChain` or `requestsOnChain`), they
  were never imported, and `MIGRATE_LEGACY_DATA` is not `true`.

## Replays under another key version

A query is charged once per account, whichever key versions sign it. The signer stores, with each
charged request, the signature and the key version that made it. A replay is answered from the
store only when the stored version is the one the replay resolves to, by its `odis-key-version`
header or by `PHONE_NUMBER_PRIVACY_LATEST_KEY_VERSION`. Otherwise the signer signs again with the
requested key and answers with the replay warning, without a second charge. If it does not hold
that key, it answers 500 with `CELO_ODIS_ERR_05`, as for a new request.

The TS signer answers every replay with the stored signature and names the requested version in the
`odis-key-version` header, so a replay under another version gets a partial signature made with the
wrong key. A combiner with both kinds of signers gets valid partial signatures for such a replay
from the Rust signers only.

The version is the nullable column `requests.key_version`. Rows imported from the TS signer have no
version, because the TS signer never recorded it. Their stored signature is never served: each
replay of such a request is signed again. The stored row is not rewritten, so this lasts until the
row is pruned (`REQUEST_PRUNING_DAYS`, default 7).

## Database failures

If the lookup for a replayed request fails, `/sign` answers 500 with `CELO_ODIS_ERR_03`. The TS
signer logged the failure and carried on as if the request were new.

## Request body size

`/sign` and `/quotaStatus` refuse a body of more than 16,000 characters with 400
`CELO_ODIS_WARN_01`, as the TS signer does. Characters are counted as JavaScript counts them, so a
body the combiner accepts is accepted here. The Rust signer counts the body as sent; the TS signer
counts it after parsing and writing it out again, so a body padded with whitespace can be refused
here and accepted there. The combiner forwards bodies without such padding. A body over 0.2 MB is
answered 413, as by the TS signer.

## Key version header

The `odis-key-version` header must be a whole number written in decimal digits, below 2^32. The TS
signer reads the header with JavaScript's `Number()`, so it also accepts `1.0`, `0x1` and `1e0` as
version 1; the Rust signer answers those with 400 `CELO_ODIS_WARN_12`. For a number of 2^32 or more
the TS signer answers 500 `CELO_ODIS_ERR_05`, because it holds no such key, and the Rust signer
answers 400 `CELO_ODIS_WARN_12`. The combiner sends plain decimal digits.

## Authentication

A request that comes through the combiner is authenticated as by the TS signer, with the two
exceptions at the end of this section. The other differences show only to a caller that reaches a
signer directly.

The signature is checked over the body as sent. The TS signer parses the body and checks the
signature over what JavaScript writes back, which has no whitespace. The combiner forwards bodies in
that form, so both signers see the bytes the client signed. A direct caller that signs one spelling
of the body and sends another is answered 401 `CELO_ODIS_WARN_02` here and accepted by the TS
signer. One that signs and sends a body with extra whitespace is accepted here and refused there.

The account address is read less strictly. An address in upper case, with a wrong checksum, without
`0x` or with `0X` is accepted. The combiner answers such a request with 401, so it does not reach a
signer. A TS signer called directly answers it with 500 `CELO_ODIS_ERR_27`.

A wallet-key signature may be sent without its `0x` prefix. The TS signer and the combiner answer
that with 401.

The first exception: a malformed wallet-key signature that the TS services accept is refused here. They
drop the first two characters of the signature whatever they are and read 65 bytes from there. So
they accept a signature that starts with `0X` or any other two characters, one with text after it,
one of 66 bytes, and in some cases one that lacks its last character. The Rust signer wants an
optional `0x` and exactly 65 bytes of hex, and answers anything else with 401 `CELO_ODIS_WARN_02`.
The combiner forwards the signature unchanged, so for such a request TS signers sign and charge
while Rust signers refuse. This is deliberate. Both accept a well-formed signature, and only a
client that sends a malformed one sees the difference.

The second exception: a DEK signature must be a JSON array of DER bytes, the form the SDK writes.
The TS services hand the parsed header to elliptic, which also accepts the DER as a hex string in
quotes and an object of hex `r` and `s`. The Rust signer answers those with 401
`CELO_ODIS_WARN_02`. The combiner forwards them unchanged, so TS signers sign and charge while Rust
signers refuse. The SDK never sends these forms; whether another client does is not yet known.
