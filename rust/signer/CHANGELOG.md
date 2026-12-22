# Rust signer changelog

## Unreleased

### Major Changes

- First release of the Rust signer, which replaces the TS signer. [MIGRATING.md](MIGRATING.md)
  lists what a TS signer's deployment must change to run it, and every difference an operator or
  client can see.

### Patch Changes

- The log line for a full node that cannot be reached gives the error as `error sending request`,
  without the trailing `for url (<BLOCKCHAIN_PROVIDER>)`.
- Upgrade `serde_json` from 1.0.154 to 1.0.157, fixing RUSTSEC-2026-0649 (RawValue
  validation bypass), RUSTSEC-2026-0650 (stack overflow while parsing nested RawValue)
  and RUSTSEC-2026-0659 (boolean map-key error handling). Rebuild the signer image to
  include the fixes. No attack path was identified through the signer's public request
  parser, which deserializes into typed request structs without `Value` or `RawValue`
  fields. The identified response-parsing attack path affects the combiner and requires
  a compromised or malicious configured signer; it is not a public-client-only attack.
- At startup the signer waits up to 60 s for a Postgres database it cannot reach, instead of
  stopping at the first failed try. A startup probe must allow for the wait; see "Database
  configuration" in [MIGRATING.md](MIGRATING.md).
