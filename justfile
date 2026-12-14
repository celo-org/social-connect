default: check fmt-check clippy check-tls check-combiner-deps check-rust-version test

check:
    cargo check --workspace

test:
    cargo nextest run --workspace

# Run the Postgres/ETL integration tests, requiring Docker (fails if unavailable)
test-postgres:
    ODIS_REQUIRE_POSTGRES_TESTS=1 cargo nextest run -p odis-signer --test postgres_integration

clippy:
    cargo clippy --workspace --all-targets -- -D warnings

fmt:
    cargo fmt --all

fmt-check:
    cargo fmt --all -- --check

# Fails if Cargo.lock holds a TLS stack other than rustls.
check-tls:
    awk '/^name = "(native-tls|openssl|hyper-tls)"$/ { print "forbidden TLS crate in Cargo.lock: " $3; found = 1 } END { exit found }' Cargo.lock

# Fails if odis-combiner links the signer, its storage or its key store outside its tests.
check-combiner-deps:
    #!/usr/bin/env sh
    set -eu
    tree=$(cargo tree --locked -p odis-combiner -e normal,build --prefix none)
    printf '%s\n' "$tree" | awk '$1 ~ /^(odis-signer|sqlx|google-cloud-secretmanager-v1)$/ { print "odis-combiner links " $1 " outside its tests"; found = 1 } END { exit found }'

# Fails if a Rust Dockerfile builds with another Rust version than rust-toolchain.toml names.
check-rust-version:
    #!/usr/bin/env sh
    set -eu
    toolchain=$(sed -n 's/^channel = "\(.*\)"$/\1/p' rust-toolchain.toml)
    if [ -z "$toolchain" ]; then
        echo "rust-toolchain.toml names no channel"
        exit 1
    fi
    status=0
    for file in dockerfiles/Dockerfile-*-rs; do
        image=$(sed -n 's/^FROM rust:\([^-@ ]*\).*/\1/p' "$file")
        if [ "$image" != "$toolchain" ]; then
            echo "$file builds with Rust ${image:-(none)}, rust-toolchain.toml names $toolchain"
            status=1
        fi
    done
    exit $status

build:
    cargo build --workspace

build-release:
    cargo build --release --workspace

# Compare the Rust combiner with the released TS combiner image on the same requests. Needs Docker,
# and fails without it.
test-differential:
    ODIS_REQUIRE_DIFFERENTIAL_TESTS=1 cargo nextest run -p odis-combiner --test differential

# Run the PNP end-to-end tests against the combiner at `url`, which reports `version`.
test-e2e-combiner url version:
    ODIS_COMBINER_SERVICE_URL={{url}} \
    DEPLOYED_COMBINER_SERVICE_VERSION={{version}} \
    corepack yarn --cwd=e2e test:combiner:celo-sepolia

# Start signer locally with mock keys against Celo Sepolia for E2E testing
run-e2e-signer:
    KEYSTORE_TYPE=Mock \
    BLOCKCHAIN_PROVIDER=https://forno.celo-sepolia.celo-testnet.org \
    CHAIN_ID=11142220 \
    DB_PATH=:memory: \
    RUST_LOG=info \
    cargo run -p odis-signer

# Run TS E2E tests against a local signer (start with `just run-e2e-signer` first)
test-e2e:
    CONTEXT_NAME=local \
    ODIS_SIGNER_SERVICE_URL=http://localhost:8080 \
    DEPLOYED_SIGNER_SERVICE_VERSION=$(cargo pkgid -p odis-signer | sed 's/.*[#@]//') \
    LOCAL_PHONE_NUMBER_PRIVACY_POLYNOMIAL=0200000000000000eb569eb8701d831a0a9ffe5df325eed2ac7f5693c758c02aad5804009fcca42ece73f7f560b3e237b60a6b0f5e0d6501516b38b0f9fa20dd944c66edf798cfea73bc232983e0885b04e3632dc125b2ad63c13676723b931d5f686d2c83165d817aaff1f84d0b008ad218eff19db698f343168cf931ba8347640123a2f826f62b66ff084273f494d4647758e9a9f889009d573705824a0e74e1f49ed234462058e53bbb4fef370b55f78da89df070c661782a84239b8c7623d09e34b9f91f7781 \
    corepack yarn --cwd=e2e test:signer
