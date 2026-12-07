---
'@celo/identity': major
---

`@celo/identity` owns the ODIS protocol types and does not depend on `@celo/phone-number-privacy-common`, which gets no further releases. Import these from `@celo/identity`:

- `AuthenticationMethod`, `KEY_VERSION_HEADER` and `signWithRawKey`.
- The combiner's endpoint paths: `CombinerEndpoint`.
- The warnings the services send: `WarningMessage`. A successful answer can carry some of them, and `getPnpQuotaStatus` returns those as `warnings`.
- The request and response types `OdisRequest`, `OdisRequestHeader` and `OdisResponse`, with `SignMessageRequest`, `PnpQuotaRequest`, their headers and response types, and the response schemas `SignMessageResponseSchema` and `PnpQuotaResponseSchema`.

Names from `@celo/phone-number-privacy-common` that have no counterpart in `@celo/identity`:

- `CombinerEndpointPNP`, `CombinerEndpointCommon` and `Endpoint`: use `CombinerEndpoint`.
- `SignerEndpoint`, `SignerEndpointPNP` and `SignerEndpointCommon`: no replacement. Clients call the combiner, not the signers.
- `ErrorMessage` and the union `ErrorType`: no replacement. `OdisUtils` throws its own `ErrorMessages` on a failed answer, before it reads the body.
- `getMessageDigest`: no replacement. `signWithRawKey` computes the digest it signs.
- `PhoneNumberPrivacyRequest` (which `@celo/identity/lib/odis/query` also exported in 5.x), `PhoneNumberPrivacyRequestHeader` and `PhoneNumberPrivacyResponse`: use `OdisRequest`, `OdisRequestHeader` and `OdisResponse`.
- `SuccessResponse`, `FailureResponse`, `getSignerEndpoint`, `getCombinerEndpoint`, `SignMessageRequestSchema` and `PnpQuotaRequestSchema` (the services validated incoming requests with these two): no replacement.
- The domain types, `DomainEndpoint` and the POPRF classes, which belong to the ODIS domains API: no replacement.
- The `WarningMessage` members `UNKNOWN_DOMAIN`, `DISABLED_DOMAIN`, `INCONSISTENT_SIGNER_DOMAIN_DISABLED_STATES` and `INVALID_NONCE`: no replacement.
- The rest of the package (the logger and `genSessionID`, environment helpers, request authentication and validation, key-version handling, the `send` response helper, service constants, wallet-client and contract getters, and test fixtures) was code for the ODIS services and their tests, and has no counterpart.

An enum imported from `@celo/phone-number-privacy-common`, such as `AuthenticationMethod`, is a separate type from identity's: TypeScript accepts its values only while both enums have the same name and members, so take enums from `@celo/identity`.

Importing `@celo/identity` no longer loads a `.env` file into `process.env`, which it did through `@celo/phone-number-privacy-common`. If your app relied on that, load it yourself, for example with `require('dotenv').config()`, before you import `@celo/identity`.
