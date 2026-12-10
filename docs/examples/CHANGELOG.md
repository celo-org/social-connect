# odis-example-scripts

## Unreleased

### Major Changes

- 1e7b82e: Remove Alfajores, which no longer runs. Celo Sepolia replaces it.

  - Removed: `OdisContextName.ALFAJORES`, `ODIS_ALFAJORES_CONTEXT_PNP` and `ODIS_ALFAJORES_CONTEXT_DOMAINS`. Use `OdisContextName.CELO_SEPOLIA` and `ODIS_CELO_SEPOLIA_CONTEXT`.

- Remove the web blinding client, `blinding/webBlindingClient.ts` and its `blind_threshold_bls_bg.wasm`, and the `blind-threshold-bls` dependency. The client could not run: the workspace got the Node build of `blind-threshold-bls`, which has no `init`, and the web build it needs comes from an archived repository. `docs/privacy.md` says what a blinding client for browsers and React Native must do.

## 1.0.2

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- Updated dependencies [8804b67]
- Updated dependencies [56164f9]
- Updated dependencies [3d18f26]
  - @celo/identity@5.1.2

## 1.0.2-beta.0

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- Updated dependencies [8804b67]
- Updated dependencies [56164f9]
- Updated dependencies [3d18f26]
  - @celo/identity@5.1.2-beta.0

## 1.0.1

### Patch Changes

- 8f95181: Upgraded Dependencies https://github.com/celo-org/social-connect/pull/144
- be529d4: Use @tsconfig/recommended
- Updated dependencies [8f95181]
- Updated dependencies [8638c3a]
  - @celo/identity@5.1.1
