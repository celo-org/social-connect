# @celo/identity

## Unreleased

### Major Changes

- `@celo/identity` has an `exports` map. The package root and the paths under `lib/`, such as `@celo/identity/lib/odis/query` and `@celo/identity/lib/odis/query.js`, keep resolving in 6.x; any other path fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`. The root exports the whole public API, types included: what `OdisUtils.Identifier`, `OdisUtils.Query`, `OdisUtils.Quota` and `OdisUtils.BlsBlindingClient` hold, next to `OdisUtils` and the protocol exports it had. Import from the root. The package declares `"sideEffects": false`, so a bundler may drop an import of it whose bindings the app never uses.

- `@celo/identity` queries ODIS with the runtime's global `fetch`, which Node 18 and later, browsers and React Native provide, and no longer depends on `cross-fetch`. When a request fails before an answer arrives, the text after `odisFetchError: ` is the runtime's error, such as `TypeError: fetch failed` in Node. Tests that stub ODIS by mocking the `cross-fetch` module no longer intercept anything: unless they stub the global `fetch`, their requests reach the real ODIS and spend quota.

- `OdisUtils.Query` exports `OdisError` and the enum `OdisErrorCode`. A failed exchange with ODIS throws an `OdisError`: its `code` says what failed, its `status` holds the HTTP status when the code comes from the status or is `RESPONSE`, and its `cause` holds the underlying error, such as the error `fetch` threw or the JSON parser's error. Its `name` is `OdisError`, so `String(error)` starts with `OdisError: `. The codes and their messages:

  - `QUOTA`: status 403, `odisQuotaError`.
  - `RATE_LIMIT`: status 429, `odisRateLimitError`.
  - `BAD_INPUT`: status 400, `odisBadInputError`.
  - `AUTH`: status 401, `odisAuthError`.
  - `CLIENT`: any other 4xx status, `Unknown Client Error <status>`.
  - `SERVER`: a 5xx or any other status outside 2xx, `Unknown failure <status>`.
  - `RESPONSE`: a 2xx answer that is not JSON or fails the answer check (`isSignMessageResponse`, `isPnpQuotaResponse` or the guard passed to `queryOdis`), `odisResponseError`.
  - `FETCH`: sending the request or reading the answer failed, `odisFetchError: ` followed by the runtime's error.
  - `TIMEOUT`: an attempt ran past `timeoutMs`, `odisFetchError: ` followed by the runtime's error.
  - `ABORTED`: the caller's `signal` fired, `odisFetchError: ` followed by the runtime's error, or by `String(signal.reason)` when it fired before or between attempts.
  - `REFUSED`: `getBlindedIdentifierSignature` or `getPnpQuotaStatus` got an answer with `success: false`; the message is the answer's `error`.

  The messages are those 5.x throws, and `ErrorMessages` keeps its values, so code that compares or matches the message keeps working. The text after `odisFetchError: ` is the runtime's own and not part of the contract. Retries go by the code: `FETCH`, `TIMEOUT`, `SERVER` and `RESPONSE` are tried three times, the others once.

  What is thrown changes in four cases:

  - A 2xx answer whose body fails while it is read throws `odisFetchError: ` followed by the runtime's error, with code `FETCH`. 5.x let the read error through, in Node node-fetch's `Invalid response body while trying to fetch <url>: ...`.
  - A 2xx answer whose body is empty or not JSON throws `odisResponseError`. 5.x let the parser's own error through, in Node node-fetch's `invalid json response body at <url> reason: ...`.
  - The caller's abort ends the call at once with code `ABORTED`. 5.x retried it twice before it threw `odisFetchError`.
  - For an answer with `success: false`, `getBlindedIdentifierSignature` and `getPnpQuotaStatus` throw an `OdisError` with code `REFUSED` and no `status`, where 5.x threw a plain `Error` with the same message. `queryOdis` still returns such an answer.

- `getObfuscatedIdentifier`, `getBlindedIdentifierSignature`, `getPnpQuotaStatus` and `queryOdis` take their optional settings in an options object, their last parameter. The required parameters keep their places, so a five-argument `getObfuscatedIdentifier` call and a three-argument `getPnpQuotaStatus` call need no change.

  - `getObfuscatedIdentifier(plaintextIdentifier, identifierPrefix, account, signer, context, blindingFactor?, clientVersion?, blsBlindingClient?, sessionID?, keyVersion?, abortController?)` becomes `getObfuscatedIdentifier(plaintextIdentifier, identifierPrefix, account, signer, context, options?)`, with `options` of type `ObfuscatedIdentifierOptions`: `blindingFactor`, `blsBlindingClient`, `clientVersion`, `sessionID`, `keyVersion`, `signal` and `timeoutMs`.
  - `getBlindedIdentifierSignature(account, signer, context, base64BlindedMessage, clientVersion?, sessionID?, keyVersion?, abortController?)` becomes `getBlindedIdentifierSignature(account, signer, context, base64BlindedMessage, options?)`, with `BlindedSignatureOptions`: `clientVersion`, `sessionID`, `keyVersion`, `signal` and `timeoutMs`.
  - `getPnpQuotaStatus(account, signer, context, clientVersion?, sessionID?, abortController?)` becomes `getPnpQuotaStatus(account, signer, context, options?)`, with `PnpQuotaOptions`: `clientVersion`, `sessionID`, `signal` and `timeoutMs`.
  - `queryOdis(body, context, endpoint, responseSchema, headers, abortController?)` becomes `queryOdis(body, context, endpoint, isResponse, headers, options?)`, with `OdisQueryOptions`: `signal` and `timeoutMs`.

  `@celo/identity` exports the four option types. `OdisQueryOptions` is also exported from `@celo/identity/lib/odis/query`, `PnpQuotaOptions` from `@celo/identity/lib/odis/quota`, and `BlindedSignatureOptions` and `ObfuscatedIdentifierOptions` from `@celo/identity/lib/odis/identifier`.

  Before:

  ```ts
  await OdisUtils.Identifier.getObfuscatedIdentifier(
    phoneNumber,
    OdisUtils.Identifier.IdentifierPrefix.PHONE_NUMBER,
    account,
    authSigner,
    serviceContext,
    blindingFactor,
    undefined,
    undefined,
    sessionID,
    undefined,
    abortController,
  )
  ```

  After:

  ```ts
  await OdisUtils.Identifier.getObfuscatedIdentifier(
    phoneNumber,
    OdisUtils.Identifier.IdentifierPrefix.PHONE_NUMBER,
    account,
    authSigner,
    serviceContext,
    { blindingFactor, sessionID, signal: abortController.signal },
  )
  ```

  The `abortController` parameter is gone: pass its `signal` instead. The call then ends at once with code `ABORTED` when the signal fires, during an attempt or between attempts, and is not retried. A signal that has already fired ends the call before it blinds, signs or sends anything.

  Each attempt has a time limit, `timeoutMs`, of 10 seconds unless you set it; 5.x had none, and a hung connection hung the call. It must be an integer from 1 to 2147483647. An attempt that runs out fails with code `TIMEOUT`, which is retried, so a call that never gets an answer ends after three times `timeoutMs` and 250 ms of waits between attempts.

  A call with more arguments than the function declares, or with options that are not a plain object (an object literal or `Object.create(null)`), throws a `TypeError` before it signs or sends anything, as do an `abortController` key in the options, a `timeoutMs` out of range and a `signal` that has no `addEventListener` method, such as the `AbortController` itself. A 5.x positional call from JavaScript would otherwise lose its settings without a word: a blinding factor passed sixth would become the options, and a caller who relied on it for replays would pay quota on every call. The messages:

  - `<function> takes at most <n> arguments; pass optional settings in the options object`
  - `<function>: options must be a plain object`
  - `timeoutMs must be an integer from 1 to 2147483647`
  - `<function>: options.signal must be an AbortSignal`
  - `<function>: use options.signal instead of options.abortController`

  TypeScript refuses the 5.x positional calls at compile time. A `queryOdis` call that passes an `AbortController` as its options compiles, because the controller has a `signal` field and so passes for `OdisQueryOptions`, and throws the `TypeError` when it runs.

- The types of accounts, identifiers and endpoints are narrower. The checks at run time do not change.

  - Accounts are viem's `Address`, `` `0x${string}` ``: the `account` parameter of `getObfuscatedIdentifier`, `getBlindedIdentifierSignature` and `getPnpQuotaStatus`, and the `account` field of `SignMessageRequest` and `PnpQuotaRequest`. An account typed `string`, such as `@celo/base`'s `Address`, no longer compiles; narrow it with viem's `isAddress` or cast it.
  - `IdentifierHashDetails.obfuscatedIdentifier` and the result of `OdisUtils.Identifier.getIdentifierHash` are viem's `Hex`, so they go into a viem contract call without a cast. The `getIdentifierHash` of `@celo/identity/lib/odis/identifier-hash`, which takes the hash function first, still returns `string`.
  - `IdentifierHashDetails.unblindedSignature` is a `string`, no longer optional: `getObfuscatedIdentifier` always sets it.
  - `queryOdis` takes only the two endpoints it can post a signed PNP request to: its `endpoint` parameter has the type `OdisQueryEndpoint`, `CombinerEndpoint.PNP_QUOTA | CombinerEndpoint.PNP_SIGN`, exported next to `CombinerEndpoint`. `/status` answers only GET, so a query to it could only fail.
  - `CombinerEndpoint.METRICS` is gone; `queryOdis` could not query it either. `CombinerEndpoint.STATUS` stays, for building the `/status` URL.

- Public parameters take a `Uint8Array` where they took Node's `Buffer`, so no declaration of `@celo/identity` names `Buffer`, a type that browsers and React Native lack:

  - `seed` in `BlsBlindingClient.blindMessage(base64PhoneNumber, seed?)`.
  - `seed` in `WasmBlsBlindingClient.blindMessage(base64PhoneNumber, seed?)`.
  - `seed` in `getBlindedIdentifier(plaintextIdentifier, identifierPrefix, blsBlindingClient, seed?)`.
  - `sigBuf` in `getPepperFromThresholdSignature(sigBuf)`.

  A `Buffer` is a `Uint8Array`, so code that passes one needs no change. A blinding client of your own that types its seed as `Buffer` no longer compiles: a class that implements `BlsBlindingClient` fails with TS2416, an object typed `BlsBlindingClient` with TS2322. Type the seed as `Uint8Array`. `getBlindedIdentifier` hands the client the seed it got, so the client can get a plain `Uint8Array` without Buffer's methods; where it needs them, convert the seed with `Buffer.from(seed)`.

- 2267c17: `@celo/identity` holds the identifier prefixes and the identifier hash, and does not depend on `@celo/odis-identifiers`, which gets no further releases. Import `IdentifierPrefix`, `getPrefixedIdentifier`, `getIdentifierHash` and `PEPPER_SEPARATOR` from `@celo/identity`; they are also `OdisUtils.Identifier.<name>` and exported by the deep path `@celo/identity/lib/odis/identifier`.

  `getIdentifierHash` in `@celo/identity` takes `(plaintextIdentifier, identifierPrefix, pepper)` and supplies the hash function itself. The function of the same name in `@celo/odis-identifiers` takes the hash function as its first parameter.

  Code that needs only these four names, such as a browser bundle that used `@celo/odis-identifiers` because it had no dependencies, can import them from `@celo/identity/lib/odis/identifier-hash`. That module imports nothing, and its `getIdentifierHash` keeps the old signature, with the hash function first. `@celo/identity` and `@celo/identity/lib/odis/identifier` also load the BLS client, viem and Node's `crypto`.

- `SignMessageResponseSchema` and `PnpQuotaResponseSchema`, which 5.x callers imported from `@celo/phone-number-privacy-common`, are gone, and `@celo/identity` no longer depends on `io-ts` or `fp-ts`. `isSignMessageResponse` and `isPnpQuotaResponse`, exported from `@celo/identity`, replace them: each takes a value and says whether it has the shape of the answer, unknown fields allowed. The fourth parameter of `OdisUtils.Query.queryOdis` takes one of these functions instead of a schema. Anything else there throws `TypeError: queryOdis: isResponse must be a function` before the request is sent.

- a02a15b: `@celo/identity` owns the ODIS protocol types and does not depend on `@celo/phone-number-privacy-common`, which gets no further releases. Import these from `@celo/identity`:

  - `AuthenticationMethod`, `KEY_VERSION_HEADER` and `signWithRawKey`.
  - The combiner's endpoint paths: `CombinerEndpoint`.
  - The warnings the services send: `WarningMessage`. A successful answer can carry some of them, and `getPnpQuotaStatus` returns those as `warnings`.
  - The request and response types `OdisRequest`, `OdisRequestHeader` and `OdisResponse`, with `SignMessageRequest`, `PnpQuotaRequest`, their headers and response types.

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

- cc5df33: `WalletKeySigner` takes a `sign191` function instead of a ContractKit instance, and `@celo/identity` no longer depends on `@celo/contractkit`. `sign191` gets the request body as `message` and the requesting address as `account`, and returns the body's EIP-191 signature by that account's key, as `signMessage` in viem does.

  Before:

  ```ts
  const authSigner: AuthSigner = {
    authenticationMethod: OdisUtils.Query.AuthenticationMethod.WALLET_KEY,
    contractKit: kit,
  }
  ```

  After, with a viem wallet client for the requesting account:

  ```ts
  const authSigner: AuthSigner = {
    authenticationMethod: OdisUtils.Query.AuthenticationMethod.WALLET_KEY,
    sign191: ({ message }) => walletClient.signMessage({ message }),
  }
  ```

  Call `signMessage` without `account`, or with the client's account object, not with the `account` address that `sign191` gets: for a client with a local private key, viem then asks the RPC node to sign (`personal_sign`), which public nodes such as Forno refuse. A viem local account signs directly: `sign191: ({ message }) => account.signMessage({ message })`.

- 4c4b4c6: `getServiceContext` needs a context name and throws on one it does not know. It used to answer the mainnet context for a missing or unknown name, so a JavaScript caller that still passed `OdisContextName.ALFAJORES`, which is now `undefined`, queried mainnet without noticing.

  - Removed: `ODIS_STAGING_CONTEXT` and `OdisContextName.STAGING`. The staging combiner no longer runs. The monitor loses its staging deploy target, and its load test no longer accepts `staging`.

- d037271: Remove the deprecated phone number API and the names that nothing sets or needs.

  - Removed: `OdisUtils.PhoneNumberIdentifier` and the deep import `@celo/identity/lib/odis/phone-number-identifier`. Each function was a deprecated wrapper around one in `OdisUtils.Identifier`, which takes `IdentifierPrefix.PHONE_NUMBER` and gives the same results:
    - `getPhoneNumberIdentifier` becomes `getObfuscatedIdentifier`. Its result's `e164Number` and `phoneHash` are `plaintextIdentifier` and `obfuscatedIdentifier`, and `PhoneNumberHashDetails` is `IdentifierHashDetails`.
    - `getBlindedPhoneNumber` becomes `getBlindedIdentifier`.
    - `getBlindedPhoneNumberSignature` becomes `getBlindedIdentifierSignature`.
    - `getPhoneNumberIdentifierFromSignature` becomes `getObfuscatedIdentifierFromSignature`.
  - Removed: `isBalanceSufficientForSigRetrieval`, `ODIS_MINIMUM_DOLLAR_BALANCE` and `ODIS_MINIMUM_CELO_BALANCE`. Use `getPnpQuotaStatus`, as their deprecation notice said. `bignumber.js` is no longer a dependency.
  - Removed: `OdisUtils.Query.signWithDEK`. `signWithRawKey(message, signer.rawKey)` gives the same signature.
  - Removed: `blockNumber` from `PnpClientQuotaStatus`. `getPnpQuotaStatus` never set it.

- a232475: Remove the ODIS domains API and `OdisUtils.CircuitBreaker`. ODIS domains are deprecated, and `@celo/encrypted-backup`, their only client, is no longer maintained. There is no replacement.

  - Removed: `sendOdisDomainRequest`, `ODIS_CELO_SEPOLIA_CONTEXT_DOMAINS`, `ODIS_MAINNET_CONTEXT_DOMAINS` and the enum `OdisAPI`. `getServiceContext` takes the context name only, and `getServiceContext(context)` answers as before; a caller that passes `OdisAPI.PNP` as a second argument drops it.
  - Renamed: the service contexts are `ODIS_CELO_SEPOLIA_CONTEXT` and `ODIS_MAINNET_CONTEXT`, without the `_PNP` suffix that set them apart from the domain contexts. A consumer that imports `ODIS_CELO_SEPOLIA_CONTEXT_PNP` or `ODIS_MAINNET_CONTEXT_PNP` uses the name without the suffix.
  - Removed: `OdisUtils.CircuitBreaker`.
  - Removed: the domain requests and the endpoints `CombinerEndpoint.DOMAIN_SIGN`, `CombinerEndpoint.DOMAIN_QUOTA_STATUS` and `CombinerEndpoint.DISABLE_DOMAIN` from the types of `OdisUtils.Query.queryOdis`. The only requests it accepts are the PNP ones.
  - Removed: the deep imports `@celo/identity/lib/odis/circuit-breaker` and `@celo/identity/lib/odis/circuit-breaker.mock`.

- 47abc42: Remove the off-chain data module, the package's implementation of CIP-8 off-chain account data: signed files at a storage root named in an account's metadata, read and written through public and encrypted accessors. The package root did not export it, so only deep imports break. There is no replacement.

  - Removed: the deep imports `@celo/identity/lib/offchain-data-wrapper`, `@celo/identity/lib/offchain/utils`, `@celo/identity/lib/offchain/storage-writers` and the seven under `@celo/identity/lib/offchain/accessors/`: `authorized-signer`, `binary`, `errors`, `interfaces`, `name`, `pictures` and `simple`.
  - Removed: `OffchainDataWrapper` and its implementation `BasicDataWrapper`, the error enum `OffchainErrorTypes`, the error classes `FetchError`, `InvalidSignature`, `NoStorageRootProvidedData` and `NoStorageProvider`, and their union `OffchainErrors`.
  - Removed: the accessors `AuthorizedSignerAccessor`, `PublicNameAccessor`, `PrivateNameAccessor`, `PublicPictureAccessor`, `PrivatePictureAccessor`, `PublicBinaryAccessor`, `PrivateBinaryAccessor`, `PublicSimpleAccessor` and `PrivateSimpleAccessor`, the interfaces `PublicAccessor` and `PrivateAccessor`, and the type `NameType`.
  - Removed: the error enum `SchemaErrorTypes`, the error classes `InvalidDataError`, `OffchainError`, `UnknownCiphertext`, `UnavailableKey` and `InvalidKey`, and their union `SchemaErrors`.
  - Removed: the storage writers `StorageWriter`, `LocalStorageWriter`, `GitStorageWriter`, `GoogleStorageWriter`, `AwsStorageWriter` and `MockStorageWriter`.
  - Removed: the helpers `writeEncrypted`, `writeSymmetricKeys`, `readEncrypted`, `deserialize`, `buildEIP712TypedData`, `signBuffer` and `resolvePath`.

  `@celo/contractkit` is not a peer dependency of `@celo/identity`, and the package does not depend on `@celo/metadata-claims` or `ethereum-cryptography`.

- d28d5fe: Require Node.js 22.12 or later. The package compiles with TypeScript's `node20` module setting, which lets CommonJS code `require` an ES module, and 22.12 is the first Node 22 release that does so by default. Older Node lines are end-of-life, and the package is compiled for ES2022. A TypeScript project that compiles against the package with `skipLibCheck` off gets TS1479 from the `viem` declarations it imports when `module` is `node16` or `node18`, or `nodenext` before TypeScript 5.8. `bundler` compiles them, as do `nodenext` from TypeScript 5.8 and `node20` from 5.9; `skipLibCheck` hides the error on any version.
- 1e7b82e: Remove Alfajores, which no longer runs. Celo Sepolia replaces it.

  - Removed: `OdisContextName.ALFAJORES`, `ODIS_ALFAJORES_CONTEXT_PNP` and `ODIS_ALFAJORES_CONTEXT_DOMAINS`. Use `OdisContextName.CELO_SEPOLIA` and `ODIS_CELO_SEPOLIA_CONTEXT`.

### Minor Changes

- 49922d5: Add Celo Sepolia testnet support

  - Add Celo Sepolia to identity's ODIS contexts and to the monitor
  - Add Celo Sepolia contract addresses and RPC endpoints

### Patch Changes

- fe06bbf: Declare `viem` as a dependency. The package imports it at runtime, so installing it in a project without viem failed with `Cannot find module 'viem'`.
- d037271: The error for a phone number that is not in E.164 format no longer contains the number, because callers may log or report the message. It reads `Invalid phone number, expected E.164 format`.
- `@celo/identity` no longer depends on `@celo/utils` or `@celo/base`. It computes the identifier hash itself, with the same result as `soliditySha3` in `@celo/utils` 8.0.3 for every string, including strings that begin or end with a zero byte, so a later `@celo/utils` release cannot change identifier hashes. Phone numbers are checked against the same E.164 rule as before. An app that imports either package itself must declare it in its own dependencies.
- The package no longer contains the Jest mock `lib/__mocks__/cross-fetch`, which only the package's own tests use.
- When `queryOdis` gets no answer from ODIS, the `odisFetchError` it throws carries the error from `fetch` as its `cause`. The message is unchanged.
- DEK signatures are made with `@noble/curves` instead of `elliptic`, which `@celo/identity` no longer depends on. Every key that signed before gives the same signature. A key that is zero after reduction modulo the curve order, such as a key that starts with `0X` or a space, the curve order itself, `''` or `'0x'`, now makes `signWithRawKey`, `getBlindedIdentifierSignature` and `getPnpQuotaStatus` throw `Invalid DEK private key` before a request is sent. Before, the request went out with a signature that matches no DEK and failed with `odisAuthError`. Without a `blindingFactor`, `getObfuscatedIdentifier` seeds the blinding with the key, so a key shorter than 32 characters still fails while blinding, as in 5.x; a longer one throws `Invalid DEK private key` before the request.

## 5.1.2

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 56164f9: Updated devchain to support CELO CR11
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [3d18f26]
  - @celo/phone-number-privacy-common@3.1.2
  - @celo/odis-identifiers@1.0.1

## 5.1.2-beta.0

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 56164f9: Updated devchain to support CELO CR11
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [3d18f26]
  - @celo/phone-number-privacy-common@3.1.2-beta.0
  - @celo/odis-identifiers@1.0.1-beta.0

## 5.1.1

### Patch Changes

- 8f95181: Upgraded Dependencies https://github.com/celo-org/social-connect/pull/144
- 8638c3a: Upgrade cross-fetch dep
- Updated dependencies [8f95181]
- Updated dependencies [8638c3a]
  - @celo/phone-number-privacy-common@3.1.1

## 5.1.0

### Minor Changes

- ad7cced: Updated the ODIS URL in the identity package. URL now points to combinerGen2.
- dbd246f: Update Combiner URLs in Identity SDK to point to K8s instead of Cloud Functions

### Patch Changes

- Updated dependencies [757b590]
- Updated dependencies [757b590]
  - @celo/odis-identifiers@1.0.0
