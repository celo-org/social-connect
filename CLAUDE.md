# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

SocialConnect is an open-source protocol that maps off-chain personal identifiers (phone numbers, Twitter handles, email, etc.) to on-chain blockchain account addresses on Celo. It uses a federated attestation model with privacy preserved through ODIS (Oblivious Decentralized Identifier Service) for identifier obfuscation.

## Repository Structure

Yarn workspaces monorepo with packages and apps:

**Packages** (`/packages`) - Published to NPM:
- `@celo/identity` - SDK for SocialConnect: identifier obfuscation through ODIS, ODIS quota,
  the identifier prefixes and hashing, and the ODIS PNP request and response types

**Apps** (`/apps`):
- `monitor` - Firebase Cloud Functions for health checks and load testing

**Services** (`/rust`): the ODIS signer and combiner, see the Rust sections below.

**End-to-end suites** (`/e2e`, private workspace `odis-e2e`): PNP tests against a running signer
or combiner, whichever implementation.

## Build Commands

```bash
yarn build              # Build all workspaces
yarn build:fast         # Build only modified packages
yarn clean              # Remove all build artifacts
yarn lint               # ESLint all packages
yarn prettify           # Auto-format code
yarn test               # Run all tests
yarn test:fast          # Test only modified packages
```

## Running Single Package Commands

```bash
yarn workspace @celo/identity run test
yarn workspace @celo/identity run build
yarn --cwd=packages/identity test
```

## Testing

Jest is configured at root level. Tests are colocated with source in `*.test.ts` or `*.spec.ts` files.
The monitor's tests run on Node's test runner instead, from `dist/`. They need `@celo/identity` built,
so run `yarn build` before `yarn test` in a fresh checkout.

E2E tests run against deployed ODIS instances. Set the version variable to the version the
service under test reports at `/status`; the suite compares it with the version the service
reports in its answers:
```bash
DEPLOYED_SIGNER_SERVICE_VERSION=<version> yarn --cwd=e2e test:signer:celo-sepolia:0   # also :1 and :2
DEPLOYED_COMBINER_SERVICE_VERSION=<version> yarn --cwd=e2e test:combiner:celo-sepolia
```

## Code Quality

- ESLint flat config (`eslint.config.js`) with TypeScript rules
- Prettier: no semicolons, single quotes, 100 char width
- CI checks formatting (`yarn prettify:diff`) and lint. There are no git hooks
- `@celo/identity`'s `lint` also type-checks its tests through `tsconfig.test.json`, which the build excludes

## Release Process

Changelogs are kept by hand. A PR that changes what users of `@celo/identity`, the monitor, the example scripts, the Rust signer or the Rust combiner see adds its entry under `## Unreleased` in that package's `CHANGELOG.md` (RELEASE.md, "Changelogs").

`@celo/identity` is the only package published to npm. Pushing the tag `@celo/identity@<version>` publishes it through `.github/workflows/release.yml`; RELEASE.md has the steps, and the `releasing-identity` skill (`.claude/skills/`) the checks between them. npm's trusted publishing settings name that file, so it keeps its name.

The Rust signer and combiner each take their version from their own `Cargo.toml` and are released apart: the tag `odis-signer-<version>` or `odis-combiner-<version>` builds the release image (RELEASE.md). The TS services' tags share these prefixes; their versions stay below 5, where the Rust versions start. `odis-common` is not released and keeps the workspace version.

The TS signer and combiner are released from `release/odis-ts-4.x`; see RELEASE.md.

## Commit Messages

Subjects follow [Scoped Commits](https://scopedcommits.com): `<scope>: <description>`, for example `monitor: set CHAIN_ID for the mainnet deploy`. There is no type prefix such as `feat` or `fix`.

- The scope names the component the commit changes. An app, package or workspace takes its directory name (`monitor`, `identity`, `e2e`). A Rust crate takes its directory name under `rust/` plus `-rs` (`signer-rs`, `combiner-rs`, `common-rs`), which keeps it apart from the TS app or package of the same name on `release/odis-ts-4.x`. Changes outside the components use `ci`, `deps` or `docs`.
- A commit that changes two components names both, separated by a comma. One that changes the whole repo uses `treewide`.
- Merges and reverts keep Git's default subject.
- The description is imperative, starts in lower case and has no full stop. It does not repeat the scope: `signer-rs: add JSON log output`, not `signer-rs: add JSON log output to the Rust signer`.

## Architecture Notes

**Cryptography**: Blind threshold BLS signatures via `blind-threshold-bls`.

## Key Dependencies

- `viem` - Modern Ethereum client for blockchain interaction
- `blind-threshold-bls` - BLS threshold signatures (aliased from `@celo/blind-threshold-bls`)

## TS signer and combiner

- The TS signer and combiner live on `release/odis-ts-4.x`, not on `main`. Fixes go to that
  branch and are released from there with a tag (RELEASE.md). Never restore their code to `main`.
- Refer to TS code by tag, which never moves: `git show odis-signer-4.0.7:apps/signer/...`,
  `git show odis-combiner-4.0.5:apps/combiner/...`.
- A fix that also applies to the Rust services gets ported to `main`.
- Requests the SDK builds must be accepted unchanged by the TS signers that operators still run
  and by the Rust services.

## Libraries

- `@celo/encrypted-backup`, `@celo/phone-number-privacy-common` and the ODIS domain API are
  sunset. Don't bring them back, and don't add domain features.
- Add a `resolutions` pin only for a security fix that the direct dependency hasn't picked up
  yet, and remove it once it has. A pin freezes the version, so a later advisory against it
  stays unfixed.
- `Cargo.toml` asks for the version `Cargo.lock` holds, as in `serde_json = "1.0.157"`. Renovate
  raises both in a crate's PR; do the same by hand. Its monthly lock refresh resolves crates as
  they were 7 days ago, and with a lower version in `Cargo.toml` it moves a younger update back,
  security fixes included. With the right one, the refresh fails until the update is old enough.
  The crates Renovate skips (`celo-threshold-bls`, `rand_core`, `rand_chacha`, `bincode`) keep
  theirs. A crate that only `Cargo.lock` names has no requirement to raise, so check its version
  in the refresh PR.

## Rust Signer Port

The Rust signer (`rust/signer`, crate name `odis-signer`) replaces the TypeScript signer (last release: tag `odis-signer-4.0.7`). PNP endpoints are fully implemented and tested; domain endpoints return 503 stubs.

### Structure

Cargo workspace with root `Cargo.toml` and three members: `rust/signer`, `rust/combiner` and `rust/common`. The signer crate is both a binary (`main.rs`) and library (`lib.rs` re-exports all modules).

```
rust/signer/src/
  main.rs                 # Startup: config → router → TCP bind → serve
  server.rs               # Router construction, AppState, startup checks, background pruning task
  config.rs               # Config struct parsed from env vars via dotenvy
  handlers.rs             # HTTP handlers (PNP sign, quota, domain stubs, status)
  types.rs                # Request/response structs, key version header parsing
  auth.rs                 # Authorization header extractor
  crypto.rs               # BLS blind partial signature (bls12-377 G2Scheme)
  errors.rs               # OdisError → HTTP status + JSON error response
  metrics.rs              # Prometheus recorder + http_metrics_layer middleware
  account_service/        # Trait + impls: mock, on-chain client, caching (moka), metered
  key_management/         # Trait + impls: mock (dev key shares), Google Secret Manager
  request_service/        # Trait + impls: SQLite (WAL mode), Postgres, legacy TS->canonical ETL, metered
rust/signer/tests/
  pnp_integration.rs      # HTTP tests against the real router with SQLite
  postgres_integration.rs # Postgres backend and ETL against a real Postgres
  startup.rs              # The built binary's refusals to start, as the operator reads them
  proxy.rs                # Full node lookups go through the proxy, as one test in its own process
  data/                   # BLS vectors from the TS library, and the script that writes them
```

### Endpoints

| Route | Status |
|---|---|
| `GET /status` | Implemented |
| `POST /sign` | Implemented (full PNP sign flow) |
| `POST /quotaStatus` | Implemented |
| `POST /domain/sign` | Stub (503) |
| `POST /domain/quotaStatus` | Stub (503) |
| `POST /domain/disable` | Stub (503) |
| `GET /metrics` | Implemented (Prometheus) |

### Build & Test Commands

Use the justfile at the repo root:

```bash
just check          # cargo check
just test           # cargo nextest run
just clippy         # clippy on all targets, tests included, with -D warnings
just fmt            # cargo fmt
just fmt-check      # fmt --check
just build          # debug build
just build-release  # release build (LTO + strip)
just run-e2e-signer # start local signer with mock keys against Celo Sepolia
just test-e2e       # run the PNP suite in `e2e/` against the local signer
just check-rust-version # fail if a Rust Dockerfile builds with another Rust version than rust-toolchain.toml
```

The default `just` target runs: check, fmt-check, clippy, check-tls, check-combiner-deps, check-rust-version, test.

### Docker

`dockerfiles/Dockerfile-signer-rs` — multi-stage build (`rust:<version>-trixie` → `debian:trixie-slim`), runs as `nobody`.

Both base images are pinned by digest. CI installs the toolchain that `rust-toolchain.toml` names, but the build stage does not read that file, so the Rust version is set in three places: `rust-toolchain.toml` and the `rust:` tag and digest in both Rust Dockerfiles. Renovate moves all three in one PR, and `just check-rust-version` fails when they differ. Bump all three together by hand. Keep both stages on the same Debian release, because a binary built on a newer release needs a newer glibc than an older runtime image has. Get a digest with `docker buildx imagetools inspect <image>:<tag>`.

### Parity with the TS signer

A combiner uses Rust and TS signers side by side, so a request the combiner forwards must get the same answer from both: status, error string, response fields, and the same charge to quota. A difference that only someone calling a signer directly can see is acceptable. Every difference an operator or client can see goes into `rust/signer/MIGRATING.md`, the migration guide for a deployment; update it in the same change.

### Design Decisions
- The signer refuses to start instead of running wrong. With a real key store it needs a persistent database and a full node. It also stops when the full node reports a chain ID other than `CHAIN_ID`, when the key store lacks the latest key, when the Postgres database holds TS tables that were never imported, when `SHOULD_MOCK_ACCOUNT_SERVICE` or `SHOULD_MOCK_REQUEST_SERVICE` is `true`, and when a boolean is not `true` or `false`. Add a new precondition as a startup check, not as a failure on the first request.
- Metric and label names are snake_case. Label values keep the TS signer's spelling where the TS signer has the same series, so one query covers both. Only the API endpoints are counted in the request metrics, not `/status`, `/metrics` or unknown paths. The test `metrics_expose_the_documented_names_and_labels` pins what dashboards and alert rules query; a change there needs a changelog entry.
- SQLite (dev/default) and PostgreSQL (production) are supported; no MySQL/MSSQL. The backend is selected by `DATABASE_URL` (scheme-dispatched: `postgres://` -> Postgres, `sqlite:` -> SQLite), falling back to `DB_PATH` (SQLite, default `:memory:`) when `DATABASE_URL` is unset.
- Both backends share one canonical `requests`/`accounts` schema; addresses are stored EIP-55 checksummed (`Address::to_string()`).
- A query is charged once per account, so `requests` has one row per `(caller_address, blinded_query)`, never one per key version. The row keeps the signature and the key version that made it (`key_version`, NULL when unknown: TS imports). `/sign` serves the stored signature only when that version equals the request's resolved version; otherwise it signs again and `record_request` reports the query as already charged. Do not infer a version for a NULL row.
- Postgres can import legacy TS-signer data (`accountsOnChain`/`requestsOnChain`) into the canonical schema when `MIGRATE_LEGACY_DATA=true`: a one-time, marker-guarded, transactional ETL that re-checksums addresses, drops NULL-signature rows, sums quota across address casings, and keeps the latest duplicate request. It never runs twice (guarded by a `legacy_migration` marker row). Without the flag, the signer refuses to start on a database that holds legacy tables but no marker row. See `request_service/legacy_migration.rs`.
- Service traits (`AccountService`, `PnpRequestService`, `KeyProvider`) behind `Arc<dyn Trait>` in `AppState` for testability
- Each service has a metered wrapper adding Prometheus counters/histograms
- Integration tests use `tower::ServiceExt::oneshot` with real SQLite (not mocked); the Postgres backend and ETL are tested against a real Postgres via testcontainers (needs Docker — skipped locally when absent, required in CI via `ODIS_REQUIRE_POSTGRES_TESTS`)

### Conventions
- Workspace layout with `Cargo.toml` at the root, modules in `/rust`
- Prefer common crates: axum, sqlx, serde, tokio, thiserror, anyhow
- Use `thiserror` for library errors, `anyhow` sparingly in main/tests only
- Use `alloy` for Ethereum-related functionality, use the `Address` type for Ethereum addresses and the `Bytes` type for binary data. Also use the `address!` macro to define Ethereum addresses.
- Repository pattern for DB access
- Config via environment variables with `dotenvy` + manual parsing (no complex config frameworks)
- Keep structs flat, derive Debug/Clone/Serialize/Deserialize where useful
- Always add tests, make sure all test cases from the TS signer (tag `odis-signer-4.0.7`) are covered
- Assert the exact error or the whole response body, not `is_err()` or the status alone. A test that only checks for failure keeps passing when a new check fails first.
- To test a database failure, break a real SQLite file from a second connection (see `database_failures_return_the_ts_error_strings`); do not fake the request service.
- Tests that read a counter compare its value before and after. They are exact under `cargo nextest`, which runs each test in its own process; under plain `cargo test` all tests share one metrics recorder.
- `tests/data/bls_vectors.json` holds what the TS signer's BLS library answers. Do not edit it by hand; regenerate it with `node rust/signer/tests/data/generate_bls_vectors.js`. A change to the `celo-threshold-bls` pin must keep `signatures_equal_the_ts_library` and `edge_inputs_are_answered_as_by_the_ts_library` passing; the one known difference is named in the second test. Renovate never updates `celo-threshold-bls`, nor `rand_core` and `rand_chacha`, because `celo-threshold-bls` takes their RNG; move them by hand. Nor does it move `bincode` off 1: key shares and public keys are bincode 1 encodings, and bincode 3.0.0 only fails to compile.
- `rust/common/tests/data/wallet_key_vectors.json` holds wallet-key signatures made by `@celo/utils` and by viem, and what the TS services answer for each. Do not edit it by hand; regenerate it with `node rust/common/tests/data/generate_wallet_key_vectors.js`. The wallet-key hash counts the body length in UTF-16 code units, as `@celo/utils` does, not in bytes as EIP-191 says.
- Make sure linting and tests pass, add common tasks to the justfile

## Rust Combiner Port

The Rust combiner (`rust/combiner`, crate name `odis-combiner`) is a port of the TypeScript combiner's PNP endpoints (last release: tag `odis-combiner-4.0.5`). It takes the code it shares with the signer from `odis-common`: authentication, logging, env helpers, request types (`AuthenticationMethod`, `KEY_VERSION_HEADER`, `is_valid_blinded_phone_number`), error strings, the full node client, body limits, the shutdown signal and metrics upkeep. It uses `odis-signer` only in its tests. The domain endpoints return 503 stubs. The crate is both a binary (`main.rs`) and a library (`lib.rs` re-exports all modules).

### Structure

```
rust/combiner/src/
  main.rs                 # Startup: config → recorder → router → TCP bind → serve
  server.rs               # Router construction, CORS, body limit, startup check, panic handler
  config.rs               # Config from env vars; every setting that would run wrong stops the start
  handlers.rs             # HTTP handlers (status, domain stubs, /sign, /quotaStatus)
  body.rs                 # Request body parsed and written back as JSON.stringify writes it
  request.rs              # Request field checks and key version resolution, as TS does them
  auth.rs                 # Wallet key + DEK authentication over the canonical body
  dek.rs                  # DEK lookup from the Accounts contract, with a short cache
  signers.rs              # Concurrent signer calls under one deadline, answer classification
  signature.rs            # BLS combine and verify, key versions, share index binding
  quota.rs                # Quota state and discrepancy warnings over the signers' answers
  errors.rs               # Failure: the error answer, its body in the TS combiner's key order
  metrics.rs              # Metric names, Prometheus recorder, request metrics layer
rust/combiner/tests/
  sign.rs                 # /sign in front of real Rust signers
  quota.rs                # /quotaStatus in front of real Rust signers
  server.rs               # Routes, CORS, transport answers, startup check
  metrics.rs              # Metric names, labels and buckets against the TS combiner's
  recorder.rs             # The global recorder, in a process of its own
  startup.rs              # The built binary's refusals to start, as the operator reads them
  proxy.rs                # Signer calls and full node lookups go through the proxy, as one test
  differential/           # the released TS combiner image and this combiner on the same requests
  common/                 # Shared test helpers
  data/                   # BLS combine and canonical body vectors, and the scripts that write them
```

### Endpoints

| Route | Status |
|---|---|
| `GET /status` | Implemented |
| `POST /sign` | Implemented |
| `POST /quotaStatus` | Implemented |
| `POST /domain/sign` | Stub (503) |
| `POST /domain/quotaStatus` | Stub (503) |
| `POST /domain/disable` | Stub (503) |
| `GET /metrics` | Implemented (Prometheus) |

### Build & Test Commands

The signer's recipes cover the combiner too (`just`, `just test`, `just clippy`, `just fmt`, since they run on the workspace). In addition:

```bash
just check-tls                                   # fail if Cargo.lock holds a TLS stack other than rustls
just check-combiner-deps                         # fail if the combiner links odis-signer, sqlx or Secret Manager outside its tests
just test-differential                           # compare with the released TS combiner image on the same requests; needs Docker
just test-e2e-combiner <url> <version>           # TS end-to-end suite against the combiner at <url> that reports <version>
```

`test-e2e-combiner` runs `yarn --cwd=e2e test:combiner:celo-sepolia` on Celo Sepolia, with `ODIS_COMBINER_SERVICE_URL` and `DEPLOYED_COMBINER_SERVICE_VERSION` set from the arguments. It spends quota of a shared test account.

### Docker

`dockerfiles/Dockerfile-combiner-rs` is built like the signer's image: multi-stage (`rust:<version>-trixie` → `debian:trixie-slim`), both base images pinned by digest, runs as `nobody`. The signer's rules for bumping the Rust version apply to it as well.

### Parity with the TS combiner

A client and an operator must see the TS combiner's answers: status, body, error strings, metric names. Every difference they can see goes into `rust/combiner/MIGRATING.md`, the migration guide for a deployment; update it in the same change.

### Design Decisions
- The signed body is the canonical one: the combiner parses the client's JSON and writes it back as `JSON.stringify` does, and the signature check, the length limit and the signer calls all use that text. A body the writer cannot reproduce exactly as JavaScript would (non-integer numbers, duplicate or digit-only keys, lone surrogates, a BOM, deep nesting) is refused with 400 `WARN_01`. Otherwise signers would check the signature over a different string than the combiner did, and some would charge a request that then fails.
- A signer entry may carry a `shareIndex`. A partial signature whose index differs from it is dropped before it counts, and the log and `combiner_bls_compute_errors_total` name that signer. The field is optional, and one index applies to every key version. A wrong index makes signers charge for requests whose partials the combiner drops, and no startup check can catch it, so the migration guide says how to read an index from a signer's own answers.
- The combiner refuses to start instead of running wrong, as the signer does. Add a new precondition as a startup check, not as a failure on the first request.
- The checks the TS combiner makes and the Rust signer does not carry the marker `TODO(all-rust-signers):` with a line on why, so they can all be found and removed once every signer makes them. `rg 'TODO\(all-rust-signers'`.
- Metric names are the TS combiner's, label names snake_case. The recorder is global to the process. Outside tests, only `main.rs` installs it, and the router takes the handle. A test installs the combiner's recorder only in a process with no in-process Rust signer: its own test binary (`tests/recorder.rs`, `tests/metrics.rs`) or once per process through a `OnceLock` (`tests/server.rs`). Tests that run Rust signers in-process use `odis_signer::metrics::install_recorder()` (`tests/common/mod.rs`).
- Tests run the combiner in front of real `odis-signer` routers on real ports; misbehaving signers are small axum servers. Assert the exact error string or the whole body.
- `tests/data/canonical_body_vectors.json` and `tests/data/combine_vectors.json` hold what the TS code answers. Do not edit them by hand; regenerate with `node rust/combiner/tests/data/generate_canonical_body_vectors.js` and `node rust/combiner/tests/data/generate_combine_vectors.js`.
- The differential test runs the TS combiner from its released image, pinned by digest, in front of in-process Rust signers. It skips without Docker, and CI requires it.

## Rust Common Library

The library `odis-common` (`rust/common`, commit scope `common-rs`) holds the code the Rust signer and combiner share. It has no `main.rs`. `just` and `just test` cover it, since they run on the workspace.

### Structure

```
rust/common/src/
  auth.rs                 # Wallet key (EIP-191) and DEK signature checks, as the TS services make them
  config.rs               # Env var helpers, ConfigError, LogFormat
  errors.rs               # TS error and warning strings, byte for byte
  full_node.rs            # Full node client (apiKey header, retries, timeout, chain ID check, URL redaction), Accounts contract and its addresses
  logging.rs              # Log output as text or JSON (LOG_FORMAT), request trace layer, LogCapture for tests
  metrics.rs              # Upkeep task that folds histogram samples into buckets
  server.rs               # Request body limits, shutdown on SIGINT or SIGTERM
  types.rs                # KEY_VERSION_HEADER, AuthenticationMethod, is_valid_blinded_phone_number
rust/common/tests/
  data/                   # Wallet-key vectors from the TS libraries, and the script that writes them
```

### Design Decisions
- Code that is the same in both services lives here. Where the services behave differently, each keeps its own code: the signer's `Authorization` extractor and the combiner's `authenticate`, the failure bodies (`OdisError`, `Failure`), key version header parsing, BLS signing and combining, the metric recorders and request metrics layers, and the DEK caches.
- Anything that writes `version` stays in a service, because `env!("CARGO_PKG_VERSION")` expands to the version of the crate it is compiled in.
- Log lines from library code carry a target under `odis_common`, such as `odis_common::auth`, not the service's. A `RUST_LOG` filter by crate needs both, as in `RUST_LOG=odis_signer=debug,odis_common=debug`.
- A change here that a client or operator can see goes into the changelog of each service that uses the code.
- Both routers take their request trace layer from `odis_common::logging::http_trace_layer()`, which logs a 5xx response at ERROR as `response failed`. A handler whose 5xx is the intended answer, as the 503 of the domain stubs, puts `ExpectedServerError` into the response's extensions and logs the request at INFO itself. Set the marker in the handler, not on an error type, so a real failure with the same status is still logged.
- `ExpectedServerError` has one definition, in `odis_common::logging`. The trace layer finds the marker by its type, so a type of the same name defined anywhere else goes unseen and the response is logged as a failure.
- `odis-combiner` uses `odis-signer` only in its tests, so the combiner links no signer code, storage or key store. `just check-combiner-deps`, run by `just` and CI, fails when the combiner's normal dependency tree holds `odis-signer`, `sqlx` or `google-cloud-secretmanager-v1`.
