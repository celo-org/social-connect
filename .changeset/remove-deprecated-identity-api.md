---
'@celo/identity': major
---

Remove the deprecated phone number API and the names that nothing sets or needs.

- Removed: `OdisUtils.PhoneNumberIdentifier` and the deep import `@celo/identity/lib/odis/phone-number-identifier`. Each function was a deprecated wrapper around one in `OdisUtils.Identifier`, which takes `IdentifierPrefix.PHONE_NUMBER` and gives the same results:
  - `getPhoneNumberIdentifier` becomes `getObfuscatedIdentifier`. Its result's `e164Number` and `phoneHash` are `plaintextIdentifier` and `obfuscatedIdentifier`, and `PhoneNumberHashDetails` is `IdentifierHashDetails`.
  - `getBlindedPhoneNumber` becomes `getBlindedIdentifier`.
  - `getBlindedPhoneNumberSignature` becomes `getBlindedIdentifierSignature`.
  - `getPhoneNumberIdentifierFromSignature` becomes `getObfuscatedIdentifierFromSignature`.
- Removed: `isBalanceSufficientForSigRetrieval`, `ODIS_MINIMUM_DOLLAR_BALANCE` and `ODIS_MINIMUM_CELO_BALANCE`. Use `getPnpQuotaStatus`, as their deprecation notice said. `bignumber.js` is no longer a dependency.
- Removed: `OdisUtils.Query.signWithDEK`. `signWithRawKey(message, signer.rawKey)` gives the same signature.
- Removed: `blockNumber` from `PnpClientQuotaStatus`. `getPnpQuotaStatus` never set it.
