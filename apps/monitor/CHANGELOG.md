# @celo/phone-number-privacy-monitor

## Unreleased

### Major Changes

- cc5df33: Replace @celo/contractkit with viem

  ### Breaking Changes

  `queryOdisForQuota` and `queryOdisForSalt` for first param instead of a string url now take an object with rpcURL and chainID.

  ```diff
  - queryOdisForQuota("https://forno.celo.org",...rest)
  + queryOdisForQuota({rpcURL: "https://forno.celo.org", chainID: 42220},...rest)


  - queryOdisForSalt("https://forno.celo.org",...rest)
  + queryOdisForSalt({rpcURL: "https://forno.celo.org", chainID: 42220},...rest)
  ```

- 1e7b82e: Remove Alfajores, which no longer runs. Celo Sepolia replaces it.

  - Removed: `OdisContextName.ALFAJORES`, `ODIS_ALFAJORES_CONTEXT_PNP` and `ODIS_ALFAJORES_CONTEXT_DOMAINS`. Use `OdisContextName.CELO_SEPOLIA` and `ODIS_CELO_SEPOLIA_CONTEXT`.

### Minor Changes

- 49922d5: Add Celo Sepolia testnet support

  - Add Celo Sepolia to identity's ODIS contexts and to the monitor
  - Add Celo Sepolia contract addresses and RPC endpoints

### Patch Changes

- Update the load-test image to Node 24.24.0, including the December 2026 Node.js security fixes. Firebase monitor runtimes are managed separately.

- 31a7ca2: Resolve body-parser to patched versions 1.20.9 and 2.4.0 within their existing major lines to fix compressed-request denial of service (CVE-2026-111181).
- b930831: Raise transitive dependencies with critical Dependabot alerts (elliptic, pbkdf2, sha.js, cipher-base, form-data, proxy-addr, tar, websocket-driver, fast-xml-parser, basic-ftp, handlebars) to fixed versions in `yarn.lock`.
- eeaa0a1: Remove the domain probe from the ODIS monitor
- 4c4b4c6: `getServiceContext` needs a context name and throws on one it does not know. It used to answer the mainnet context for a missing or unknown name, so a JavaScript caller that still passed `OdisContextName.ALFAJORES`, which is now `undefined`, queried mainnet without noticing.

  - Removed: `ODIS_STAGING_CONTEXT` and `OdisContextName.STAGING`. The staging combiner no longer runs. The monitor loses its staging deploy target, and its load test no longer accepts `staging`.

- 9fef910: Remove the signer's e2e quota bypass: `TEST_QUOTA_BYPASS_PERCENTAGE` is no longer read, the `test_quota_bypassed_requests` metric is gone, and the monitor's load test loses its `--bypassQuota` option.

- The monitor makes a new private key at random instead of from a mnemonic, and derives accounts with viem. It no longer depends on `@celo/base`, `@celo/cryptographic-utils`, `@celo/utils` or `@celo/wallet-local`. The requests it sends for a given key are unchanged.

- Without `--privateKey` or `--useDEK`, the load test sends each second's requests in one burst. Making a key from a mnemonic took several milliseconds, which spread the requests out, capped the rate and counted towards the reported latency. Latency figures are therefore not comparable with those of earlier versions.

- Each load-test request asks for its own random phone number with `--useDEK` too. Requests sent together all asked for the same number.

- `yarn loadTest` runs the compiled script from `dist/` instead of compiling the source with `ts-node`, so run `yarn build` first, and again after a change.

- Deploy with `firebase-tools` 16.

- Upgrade `firebase-functions` from 6 to 7.

- Remove the `config:get:*` and `config:set:*` scripts. They read and wrote Firebase's `functions.config()`, which the monitor does not read: its settings are in `.env.<project>`.

## 3.1.0

### Minor Changes

- 89dc2a9: Updated to run on cloud function gen2 using node18. Updated test script to point to latest Clabs Signer deployments.

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 14269eb: Added `ts-node` to monitor package
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [56164f9]
- Updated dependencies [3d18f26]
  - @celo/encrypted-backup@5.0.6
  - @celo/identity@5.1.2
  - @celo/phone-number-privacy-common@3.1.2

## 3.1.0-beta.0

### Minor Changes

- 89dc2a9: Updated to run on cloud function gen2 using node18. Updated test script to point to latest Clabs Signer deployments.

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 14269eb: Added `ts-node` to monitor package
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [56164f9]
- Updated dependencies [3d18f26]
  - @celo/encrypted-backup@5.0.6-beta.0
  - @celo/identity@5.1.2-beta.0
  - @celo/phone-number-privacy-common@3.1.2-beta.0

## 3.0.2

### Patch Changes

- 8f95181: Upgraded Dependencies https://github.com/celo-org/social-connect/pull/144
- Updated dependencies [8f95181]
- Updated dependencies [8638c3a]
- Updated dependencies [8638c3a]
  - @celo/encrypted-backup@5.0.5
  - @celo/identity@5.1.1
  - @celo/phone-number-privacy-common@3.1.1
