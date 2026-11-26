---
'@celo/identity': major
---

`@celo/identity` no longer depends on `@celo/phone-number-privacy-common`, which gets no further releases. The ODIS request and response types, endpoints, error strings, `KEY_VERSION_HEADER`, `signWithRawKey` and `getMessageDigest` are exported from `@celo/identity` itself. Import them from there; enums such as `AuthenticationMethod` from `@celo/phone-number-privacy-common` are no longer the same type as identity's. The endpoint paths are in two enums, `SignerEndpoint` and `CombinerEndpoint`; `CombinerEndpointPNP`, `SignerEndpointPNP`, `CombinerEndpointCommon`, `SignerEndpointCommon` and `Endpoint` from `@celo/phone-number-privacy-common` have no counterpart: use `CombinerEndpoint` or `SignerEndpoint`.

The rest of `@celo/phone-number-privacy-common` did not move and has no replacement: the ODIS domain API and POPRF, and the code only the signer and combiner used. That includes `genSessionID`, `getSignerEndpoint`, `getCombinerEndpoint`, `getAccountsContract`, `getOdisPaymentsContract`, `getCUSDContract`, `rootLogger` and `TestUtils`. Identity's `ErrorMessage` lacks these members of `common`'s: `DOMAIN_ALREADY_DISABLED_FAILURE`, `UNSUPPORTED_DOMAIN`, `SIGNER_DISABLE_DOMAIN_FAILURE`, `THRESHOLD_DISABLE_DOMAIN_FAILURE`, `SIGNER_DOMAIN_QUOTA_STATUS_FAILURE`, `THRESHOLD_DOMAIN_QUOTA_STATUS_FAILURE` and `SIGNATURE_AGGREGATION_FAILURE`. Its `WarningMessage` lacks `UNKNOWN_DOMAIN`, `DISABLED_DOMAIN`, `INCONSISTENT_SIGNER_DOMAIN_DISABLED_STATES` and `INVALID_NONCE`.

Importing `@celo/identity` no longer loads a `.env` file into `process.env`, which it did through `@celo/phone-number-privacy-common`. If your app relied on that, load it yourself, for example with `require('dotenv').config()`, before you import `@celo/identity`.
