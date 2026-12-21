# Rust combiner changelog

## Unreleased

### Major Changes

- First release of the Rust combiner, which replaces the TS combiner.
  [MIGRATING.md](MIGRATING.md) lists what a TS combiner's deployment must change to run it, and
  every difference an operator or client can see.

### Patch Changes

- The combiner refuses to start if two entries in `PNP_ODIS_SERVICES_SIGNERS` have the same
  `/quotaStatus` request URL.
- The log line for a full node that cannot be reached gives the error as `error sending request`,
  without the trailing `for url (<BLOCKCHAIN_PROVIDER>)`.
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
