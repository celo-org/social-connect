# Rust combiner changelog

Changes an operator sees when moving from the TS combiner (`odis-combiner-4.0.5:apps/combiner`) to
the Rust combiner.

## Security updates

- Upgrade `serde_json` from 1.0.154 to 1.0.157, fixing RUSTSEC-2026-0649 (RawValue
  validation bypass), RUSTSEC-2026-0650 (stack overflow while parsing nested RawValue)
  and RUSTSEC-2026-0659 (boolean map-key error handling). Rebuild the combiner image to
  include the fixes. The identified stack-overflow attack path requires a compromised or
  malicious configured signer returning a crafted successful response; parsing happens
  before response-schema and BLS verification. A public client alone cannot supply that
  response. The 64 KiB signer-response limit remains enforced; a crash within that limit
  has not been demonstrated. Public requests use the custom canonical-body parser, not
  `serde_json::Value`'s affected raw-value handling. No application attack path was
  identified for the validation-bypass or boolean map-key advisories.

## Migrating a deployment

A manifest written for the TS combiner needs these changes before it can run the Rust combiner. The
sections below give the details.

| Variable                    | Change                                                                                                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BLOCKCHAIN_PROVIDER`       | Required. The TS combiner falls back to the chain's public RPC; the Rust combiner stops.                                                                                                                                                               |
| `CHAIN_ID`                  | Set to 42220 on mainnet. The default is Celo Sepolia (11142220), so a mainnet manifest that omits it stops at startup: the full node reports 42220. The TS combiner instead runs with Celo Sepolia's settings, its Accounts contract address included. |
| `LOG_FORMAT`                | Set to `json` or `text`. `stackdriver` and `human` stop the combiner.                                                                                                                                                                                  |
| `PNP_ODIS_SERVICES_SIGNERS` | Optional `shareIndex` on each entry; see "Share indices". On mainnet, see the note below.                                                                                                                                                              |

On mainnet, do not set `shareIndex` on any entry while version 2 is listed in `PNP_KEYS_VERSIONS`,
until each share holder has confirmed that their version 2 index equals their version 1 index. One
`shareIndex` applies to every key version, and a signer whose version 2 index differs would have its
partial dropped after it charged for the request.

The metric labels `statusCode` and `codeSegment` are now `status_code` and `code_segment`. Change
dashboards and alert rules before the swap; see "Metrics".

The TS variables that the Rust combiner does not read are listed under "Not supported" and
"Variables without effect". The Rust combiner reads no boolean variables, but refuses to start on
`PNP_SHOULD_MOCK_ACCOUNT_SERVICE=true`.

A deployment that runs TS and Rust signers side by side sees `WARN_17` (the signers' answers
differ) whenever the collected successes include both kinds, because they report different
`version` strings. The TS combiner does the same today.

## Configuration

The Rust combiner reads the TS combiner's variable names with the TS defaults. It always reads the
environment, where the TS combiner ignores it unless `NODE_ENV=production`, so there is no built-in
development configuration: the three required variables must be set for any run.

Required: `PNP_ODIS_SERVICES_SIGNERS`, `PNP_KEYS_VERSIONS` and `BLOCKCHAIN_PROVIDER`. The TS
combiner falls back to the chain's public RPC when `BLOCKCHAIN_PROVIDER` is unset; the Rust
combiner stops.

### Not supported

- TLS termination. `SERVER_SSL_KEY_PATH` and `SERVER_SSL_CERT_PATH` are not read. The combiner
  serves plain HTTP; terminate TLS in front of it.
- Trace export. `TRACER_ENDPOINT` and `TRACING_SERVICE_NAME` are not read.
- A signer's `fallbackUrl`. An entry that carries it is accepted, and the combiner calls a signer
  only at its `url`, never at the fallback.
- The no-quota cache. `PNP_SHOULD_CHECK_QUOTA` is not read, so the combiner never serves a
  `/quotaStatus` answer from a cache and never skips the signers.
- Domain endpoints. `DOMAINS_API_ENABLED` and the other `DOMAIN*` variables are not read.

### Variables without effect

These are not read, whatever their value, and nothing stops the start.

| Variable                           | Why it has no effect                                                   |
| ---------------------------------- | ---------------------------------------------------------------------- |
| `PHONE_NUMBER_PRIVACY_API_ENABLED` | The PNP API is always on. Stop the combiner to take it down.           |
| `PNP_SHOULD_AUTHENTICATE`          | The combiner always authenticates, so it always needs a full node.     |
| `PNP_SHOULD_CHECK_QUOTA`           | There is no no-quota cache; see above.                                 |
| `PNP_MOCK_DEK`                     | Only the TS mock account service reads it; see "Refused at startup".   |

### Signer entries

`PNP_ODIS_SERVICES_SIGNERS` is a JSON list of objects with a string `url`. Other fields, including
the TS combiner's `fallbackUrl`, are ignored, but a field that differs from `shareIndex` only by
case or `_`/`-` separators is refused at startup. An entry may also carry a `shareIndex`, which the
TS combiner does not read; see "Share indices".

### Refused at startup

Each refusal names the variable and says what to change.

- `PNP_SHOULD_MOCK_ACCOUNT_SERVICE` set to `true`, in any case. The TS combiner then answers every
  DEK lookup with `PNP_MOCK_DEK`; the Rust combiner has no mock account service and would query the
  full node instead. Any other value is ignored, as TS ignores it. The Rust signer stops on its
  mock switches in the same way.
- A `CHAIN_ID` other than 42220 (Celo mainnet) or 11142220 (Celo Sepolia). The combiner knows the
  Accounts contract address only for these two chains, and the TS combiner has no variable to set it.
- A full node that does not answer `eth_chainId`, or that reports a chain other than `CHAIN_ID`.
  Each try of this check may take `PNP_FULL_NODE_TIMEOUT_MS`, and a failed try is retried up to
  `PNP_FULL_NODE_RETRY_COUNT` times, so with the defaults a full node that never answers stops the
  start after about 7.3 s: six tries of 1 s and the waits between them.
- A signer `url` that does not parse as an `http://` or `https://` URL once the endpoint is
  appended, such as an empty string, a host name without a scheme or a URL that ends in a space.
  The TS combiner starts, and every call to that signer fails unless its entry has a `fallbackUrl`.
  The combiner calls the URL as written, trailing slash included.
- Two signer entries with the same `shareIndex`.
- A signer field that differs from `shareIndex` only by case or `_`/`-` separators; use `shareIndex`.
- A signer list or key version list that is not valid JSON of the expected shape.
- `PNP_ODIS_SERVICES_TIMEOUT_MILLISECONDS` or `PNP_FULL_NODE_TIMEOUT_MS` of 0.
- A key version whose `threshold` is 0 or above the number of signers. This is checked before the
  polynomial is decoded.
- A polynomial or public key that does not decode, or that does not encode back to the bytes it was
  decoded from. The decoder in the BLS library accepts trailing bytes, and the combiner does not.
- A key version whose `threshold` is not its polynomial's degree plus one. The Rust library takes
  the threshold from the polynomial, where TS passes the configured number, so the two must agree.
- A key version whose `pubKey` is the identity point or is not the constant term of its polynomial.
- Two entries with the same `keyVersion`. The TS combiner silently uses the first.
- A `PNP_KEYS_CURRENT_VERSION` that is not in the key version list.
- `BLOCKCHAIN_PROVIDER` unset or empty.
- `LOG_FORMAT` other than `text` or `json`. The TS combiner's `stackdriver` and `human` stop the
  combiner. `RUST_LOG` sets the log level. Code the combiner shares with the signer logs under the
  target `odis_common`. A `RUST_LOG` filter by crate needs both, as in
  `RUST_LOG=odis_combiner=debug,odis_common=debug`.

### Numbers

A number that does not parse, such as `SERVER_PORT=abc`, stops the start. The TS combiner reads
numbers as `Number(value ?? default)`: it starts with `NaN` for `abc`, and it reads an empty string
as 0 and not as the default. The Rust combiner stops on an empty number too, including `CHAIN_ID`,
which TS reads as unset and then takes Celo Sepolia. An empty `LOG_FORMAT` is the one empty value
TS treats as unset (its default is `human`); the Rust combiner stops on it, and its default
is `text`. `PNP_FULL_NODE_RETRY_COUNT` counts retries after the first try, where TS counts all tries.
A full node lookup is capped at `PNP_FULL_NODE_TIMEOUT_MS`, all of its tries included, as in the
Rust signer. Only the startup chain ID check gives each try that time.

TS's viem transport also retries inside each try: network errors, HTTP 403, 408, 413, 429, 500, 502,
503 and 504, and JSON-RPC errors -1, -32005 and -32603, up to three times (viem 2.37.9). The Rust
combiner does not, so one try is one request to the full node.

## DEK cache

The DEK cache drops an entry 5 seconds after it was stored. The TS cache hands the old entry to every
caller while it fetches a new one, and deletes it if that fetch fails. A failed lookup is never
kept; the next request asks the full node again.

## Request bodies

The combiner parses the client's JSON body and writes it back as `JSON.stringify` does: compact,
keys in the order sent, unknown fields kept. The signature check, the 16,000 character limit (UTF-16
code units of that form, so whitespace does not count) and the signer calls all use it. A body the
Rust writer cannot reproduce exactly as JavaScript would is refused with 400 `CELO_ODIS_WARN_01`,
where the TS combiner accepts it. Signers would otherwise check the signature over different
strings, and some would charge a request that then fails. Refused:

- A number that is not an integer from -(2^53 - 1) to 2^53 - 1, such as `1.0`, `1e2`, `-0`, `1e400`
  (which JavaScript writes as `null`) or a 20-digit integer.
- A key that appears twice in one object. JavaScript keeps the last value at the first key's place.
- A key made only of ASCII digits, in any object. JavaScript moves integer-like keys to the front.
  The combiner refuses every such key, a superset of those JavaScript moves.
- A lone surrogate escape such as `"\ud83d"`, which JavaScript accepts and writes back.
- A UTF-8 byte order mark before the body, an invalid UTF-8 byte (JavaScript reads it as U+FFFD),
  and nesting of 128 or more levels.

Transport differences, none of which touch a client that uses the SDK:

| Request                                                                                                       | TS combiner                                                                        | Rust combiner                       |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------- |
| `Content-Type` is not JSON, does not parse (such as a parameter without `=` or a trailing `;`), or is missing | Express skips the body; the handler sees an empty object and answers 400 `WARN_01` | 400 `WARN_01`                       |
| `charset` other than UTF-8                                                                                    | `utf-*` is decoded and served; anything else gets 415 with an HTML body            | 400 `WARN_01`                       |
| `Content-Encoding` `gzip` or `deflate`                                                                        | inflated; a body that does not inflate gets 400 with an HTML body                  | 400 `WARN_01`; nothing is decoded   |
| any other `Content-Encoding` but `identity`, or the header sent twice                                         | 415 with an HTML body                                                              | 400 `WARN_01`                       |
| malformed JSON                                                                                                | 400 with an HTML body and no CORS headers                                          | 400 `WARN_01` with the CORS headers |

Both read the body as is when `Content-Encoding` is `identity`, in any case, or empty. When
`charset` appears twice, both use the last one, and both read an empty `charset=""` as UTF-8.

## Request fields

- The `odis-key-version` header counts only when, after trimming whitespace, it is plain decimal
  digits. `1.0`, `0x1`, `0b1`, `0o1`, `1e0` and `+1`, which JavaScript's `Number()` reads as a
  version, count as absent, so the current version is used. A header sent twice counts as absent,
  as in TS, where Node joins the values and `Number()` reads NaN. A digit string beyond `u32` is an
  unsupported version (400 `WARN_12`); TS counts one above about 1.8e308 as absent, because
  `Number()` reads it as `Infinity`.
- The blinded query must be 64 characters of strict base64, whose unused padding bits are zero.
  TS's `is-base64` also accepts padding bits that are not zero, as in a query ending in `B==`: the
  TS combiner forwards it, every signer fails to compute the BLS signature and answers 500 `ERR_05`,
  and the request ends in 500 `ERR_07`. The Rust combiner answers 400 `WARN_01` and calls no
  signer.
- An explicit `null` for `authenticationMethod`, `sessionID` or `version` is refused with 400
  `WARN_01`, as in TS. The Rust signer accepts it.
- `/quotaStatus` with a key version that is not configured answers 400 `WARN_12`, as `/sign` does.
  The TS combiner answers 500 `ERR_00` there, because its lookup throws. As in TS, `/quotaStatus`
  authenticates before it reads the key version, so a request that also has a bad signature gets
  401 `WARN_02`.

## Authentication

The combiner checks the signature itself, over the body as `JSON.stringify` writes it (see "Request
bodies"), before it calls any signer. The order is the TS order: a missing `Authorization` header,
then the account, then the DEK lookup for `encryption_key` requests, then the signature. A failed
DEK lookup is answered 401 `WARN_02`, as in TS.

- A malformed wallet-key signature that the TS combiner accepts is refused with 401 `WARN_02`. TS
  drops the first two characters of the signature whatever they are and reads r, s and v at fixed
  positions, so it accepts a `0X` or any other two-character prefix, text after the signature, 66
  bytes, and, when v is 28, a signature one hex character short. The Rust combiner wants a
  lowercase `0x` and exactly 65 bytes of hex. The TS combiner forwards such a header unchanged, so
  today TS signers sign and charge it while Rust signers refuse it.
- A DEK signature is read only as a JSON array of DER bytes, the form the SDK writes
  (`signWithRawKey`). TS hands the parsed header to elliptic, which also accepts the DER as a hex
  string in quotes and an object of hex `r` and `s`. The Rust combiner answers those with 401
  `WARN_02`, as the Rust signer does.
- The Rust signer accepts some requests that the TS services refuse: an account without `0x`, with
  `0X`, in upper case or with a wrong checksum, and a wallet-key signature without `0x`. Its
  changelog lists them under "Authentication". The combiner refuses them with 401 `WARN_02`, as the
  TS combiner does, so they never reach a signer. An account is refused before the DEK lookup.

## Calls to signers

- A signer's answer above 64 KiB (65,536 bytes) is refused, whether or not it declares its length
  and whatever its status. It counts as a failure without a status (`ERR_09`), so an oversized
  error answer does not enter the majority status. The TS combiner reads answers of any length.
- Calls to signers and full node lookups go through the proxy that `HTTP_PROXY`, `HTTPS_PROXY`
  or `ALL_PROXY` names (or its lower-case form), except to hosts that `NO_PROXY` lists. With
  `REQUEST_METHOD` set, `HTTP_PROXY` is ignored, as in CGI. The combiner reads the variables once,
  at startup. The TS combiner's calls ignore them: node-fetch, which calls the signers, never reads
  them, and Node's `fetch`, which the TS full node client uses, reads them only with
  `NODE_USE_ENV_PROXY=1`, which neither TS image nor its `.env` sets. A deployment that sets a
  proxy variable for other reasons must list the signers and the full node in `NO_PROXY`.
- The `odis-key-version` header of a `/sign` answer is read as in a request (see "Request fields"):
  plain decimal digits after trimming. TS also takes other spellings that `Number()` reads as the
  same version, such as `1.0`. Signers write plain digits.
- `performedQueryCount` and `totalQuota` in a signer's success must be integers from 0 to
  2^64 − 1, written without a fraction, an exponent or a minus sign: `2.0`, `1e2` and `-0` are
  refused. TS takes any number. Signers write plain integers.
- Requests to signers carry `Accept`, `Content-Type`, `Authorization`, `odis-key-version`, `Host`
  and `Content-Length`, and nothing else. The TS combiner's node-fetch 2.7.0 also sends
  `User-Agent: node-fetch/1.0 (+https://github.com/bitinn/node-fetch)` and
  `Accept-Encoding: gzip,deflate`, and Node adds `Connection: keep-alive`. Signer operators can
  see the difference, for example in access logs.

## Share indices

A signer entry may name the share index its signer holds, as `{"url": "...", "shareIndex": 2}`.
Before a signer's partial signature counts toward the threshold, the combiner compares the index
the partial carries with the entry's `shareIndex`. On a mismatch it drops the partial: the log line
`CELO_ODIS_ERR_06 SIG_ERR BLS partial signature verification Failure` names the signer's URL and
the expected and received index, and `combiner_bls_compute_errors_total` counts it under the
signer's URL. The signer's quota numbers still count. With an index on every entry, a signer that
answers with another signer's share is named instead of the request failing with nobody to blame.

The field is optional. The combiner names every entry without one in a warning at startup and does
not check that signer's index; its partials are still verified when a combination fails.

To find a signer's index, take the `signature` from one of its `/sign` answers, base64-decode it
and read the last four bytes as a little-endian unsigned integer. The TS combiner logs the answer
as `received 'OK' response from signer`; the Rust combiner logs the partial as `Received a partial
signature`. On a little-endian machine (x86 or ARM):

```sh
echo '<signature>' | base64 -d | tail -c 4 | od -An -t u4
```

Indices count from 0: the dev keys' share 1 has index 0. One index applies to every key version in
`PNP_KEYS_VERSIONS`. If a signer's index differs between key versions, leave `shareIndex` out of
its entry.

A wrong `shareIndex` is costly and no startup check catches it: the signer signs and charges every
request, and the combiner then drops its partial. Read each index from the signer's own answers
before you set it.

## Quota state

- A signer's non-2xx answer never counts toward the quota numbers. The TS combiner lets one in if
  its body says `success: true`.
- When the signers' total quota disagrees, `combiner_warnings_total` counts `WARN_06`. The TS
  combiner counts `WARN_18` there, which is the label for a disagreement in the query count.

## Metrics

- A signer call cut off at the deadline counts in `combiner_sig_request_errors_total` with
  `error_type` `ERR_10`. The TS combiner means to do the same, but its HTTP client reports a
  deadline as a cancellation, so it counts `WARN_08` in `combiner_warnings_total`. Cancelled calls
  (an early stop) count `WARN_08` in both.
- `combiner_warnings_total` labels the discrepancy warnings (`WARN_17`, `WARN_06`, `WARN_18`) with
  the endpoint. The TS combiner writes `endpoint="undefined"` there, because it reads the URL from
  Express's request prototype.
- `combiner_sig_response_errors_total{status,signer,endpoint}` is new. It counts signer answers with
  a non-2xx status and a JSON body. The TS combiner increments it but never exports it.
- `combiner_bls_compute_errors_total` carries the signer's URL in `signer`. The TS combiner writes
  the request path there (`signer="/sign"`), and its log line for a dropped partial signature names
  the request path too; the Rust combiner's names the signer's URL.
- A `/sign` that fails with 403 counts `CELO_ODIS_WARN_03` in `combiner_warnings_total`. The TS
  combiner means to and never does: it tests whether the error is a key of its warning enum, not a
  value.
- `signer_tail_latency` gets one sample per `/sign` request that collects enough partial
  signatures, from the first kept partial to the start of the first combination attempt, failed
  or not.
  `combiner_signature_aggregation_latency` gets one sample per combination attempt, failed ones
  included. The TS combiner samples the tail latency at every attempt and the aggregation at every
  successful one, and combines once more after the signer calls end, so a request that combines on
  its first attempt gives two samples of each.
- `combiner_connection_closed_total` is new. It counts requests whose client closed the connection
  before the answer, and is exported at 0 from startup.
- `combiner_requests_total` and `combiner_responses_total` count every answer on `/sign` and
  `/quotaStatus`, including those the TS combiner never counts. A body that Express answers with its
  own error page (see "Request bodies"), such as malformed JSON, gets 400 here and also counts
  `WARN_01` in `combiner_warnings_total`. A body above the size limit counts as a 413, whether or
  not it declares its length. A handler panic counts as a 500; when a TS handler throws, the request
  counts and the response does not.
- Not exported: `combiner_event_loop_lag` and Node's default metrics (`process_*`, `nodejs_*`).

Label names are snake_case, the Prometheus convention. The TS combiner uses camelCase for two
labels, so alert rules and dashboard queries that filter on them must be changed before the swap.
A query on the old names matches nothing and gives no error.

| Metric                       | TS combiner label | Rust combiner label |
| ---------------------------- | ----------------- | ------------------- |
| `combiner_responses_total`   | `statusCode`      | `status_code`       |
| `combiner_full_node_latency` | `codeSegment`     | `code_segment`      |

Other names, label names, the `app` label (`SERVICE_NAME`) and the histogram buckets (0.001, 0.01,
0.1, 0.5, 1, 2, 5 and 10 seconds) are the TS combiner's.

## Routes and transport

- `/status` answers `{"version":"<workspace version>"}`. The version is the Rust workspace version.
- `/metrics` serves the Prometheus text.
- The combiner listens on IPv4 only (`0.0.0.0`). The TS combiner calls `listen(port)`, so Node
  listens on `::`, which on Linux takes IPv4 connections too, and on `0.0.0.0` only when the host
  has no IPv6. A client or probe that reaches the pod over IPv6 gets its connection refused.
- The three `/domain/*` routes answer 503 `CELO_ODIS_WARN_13` and count it in
  `combiner_warnings_total`, as the TS combiner does with the domains API off.
- A response with a 5xx status is logged at ERROR as `response failed`, with the status in
  `classification`. The 503 of a `/domain/*` route is not: it is the intended answer, and any client
  can ask for it. It is logged at INFO, with the `WARN_13` text as the message and the route in
  `endpoint`. An alert on ERROR lines therefore does not fire on domain requests.
  `combiner_responses_total` still counts the 503, so an alert on the rate of 5xx responses must
  leave it out. Leave out only that status, so another 5xx of a domain route still counts:
  `rate(combiner_responses_total{status_code=~"5.."}[5m]) unless rate(combiner_responses_total{endpoint=~"/domain/.*",status_code="503"}[5m])`.
- Every response carries the three CORS headers, with the TS values. That includes 404, 405, 413 and
  the answer to a malformed body. Every `OPTIONS` request gets 200 with the headers and an empty body.
- Responses carry no `X-Powered-By` and no `ETag` header, and their `Content-Type` is
  `application/json`, without `; charset=utf-8`.
- Request metrics are labelled with the route (`/sign`), where the TS combiner labels with the raw URL,
  query string included. A `GET /sign` is counted under `/sign`; TS counts only requests that reach the
  POST handler. Unknown paths, `/status` and `/metrics` are not counted.
- The combiner sets no time limit on reading a request's headers or body, so a client that sends
  slowly holds its connection open. The TS combiner runs on Node 24's HTTP server, which answers
  408 and closes the connection when the headers take longer than 60 seconds (`headersTimeout`) or
  the whole request longer than 300 seconds (`requestTimeout`). Node checks every 30 seconds, so the
  cut can come up to 30 seconds later.

Routing and transport answers come from axum, not Express. None of these touch a client that uses
the SDK's paths and headers. Answers to bodies that Express refuses or skips are under "Request
bodies".

| Request                                 | TS combiner                                               | Rust combiner                                                                                                                                                              |
| --------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/SIGN`, `/quotastatus`                 | served; Express ignores case                              | 404                                                                                                                                                                        |
| `/sign/`                                | served                                                    | 404                                                                                                                                                                        |
| `GET /sign`                             | 404 with an HTML body                                     | 405 with `Allow: POST` and an empty body                                                                                                                                   |
| unknown path                            | 404 with an HTML body                                     | 404 with an empty body                                                                                                                                                     |
| `OPTIONS` on an unknown path            | 404                                                       | 200                                                                                                                                                                        |
| `OPTIONS /sign`, `OPTIONS /quotaStatus` | 200 with `Allow: POST` and the body `POST` as `text/html` | 200 with `Allow: POST` and an empty body                                                                                                                                   |
| body above 209,715 bytes                | 413 with an HTML body                                     | 413 as `text/plain`: `length limit exceeded` when the request declares its `Content-Length`, `Failed to buffer the request body: length limit exceeded` for a chunked body |
| Express's 400, 413 and 415 error pages  | no CORS headers                                           | CORS headers                                                                                                                                                               |
| HTTP/2 without TLS (h2c)                | 400, then the connection is closed                        | the connection is closed without an answer                                                                                                                                 |
