# @celo/phone-number-privacy-combiner

## 4.0.6

### Patch Changes

- Update the container runtime to Node 24.24.0, including the December 2026 Node.js security fixes and OpenSSL 3.5.10. Rebuild and redeploy the image to apply the fixes.
- Ignore a signer's error answer that is not an ODIS response, such as a reverse proxy's error page, and log `Ignoring non-ODIS error response from signer`. Such a page with a top-level `status` field made domain requests fail even when enough signers answered (#482).

## 4.0.5

### Patch Changes

- Start without compiling TypeScript. `yarn start:docker` and `yarn start:docker:tracing` run the build the image already holds, so a pod no longer spends one to two minutes and up to 1.5 GiB of memory on `tsc` at every start (#493).
- Keep only production dependencies in the image. TypeScript, Jest and ts-node are no longer installed (#493).
- The image works with charts that run `sleep 60; yarn start:docker` and with those that run `exec node dist/index.js` (celo-org/charts#594). A probe `initialDelaySeconds` that waited for the start-time compile can be lowered.

## 4.0.4

### Patch Changes

- Update body-parser to 1.20.9 and 2.4.0, fixing a denial of service through compressed requests (CVE-2026-111181, GHSA-27r3-jxmh-p828) (#488).
- Update the container runtime to Node 24.22.3 (#486).

## 4.0.3

### Patch Changes

- Update the container runtime to Node 24.22.2 (#478).
- Pin patched versions of the dependencies with critical Dependabot alerts through Yarn resolutions, among them `elliptic` 6.6.1 and `form-data` 2.5.6 and 4.0.6.
- Update `basic-ftp` to 6 (#479).

## 4.0.2

### Patch Changes

- Update `@fastify/busboy` to 3.2.5 in the shared lockfile, for GHSA-x8mw-p69m-v3mx (CVE-2026-19481). Only the monitor depends on it, through Firebase Admin (#477).

## 4.0.1

### Patch Changes

- Report version 4.0.1 in `/status` and in answers. 4.0.0 reported 3.3.3 (#476).

## 4.0.0

### Major Changes

- Read DEKs from the chain through viem instead of ContractKit (#317).
- Add the setting `CHAIN_ID`. It picks the Accounts contract the combiner reads DEKs from: `42220` for mainnet, `11142220` for Celo Sepolia. Any other value, or none, uses Celo Sepolia's contract (#362).
- Support Celo Sepolia in place of Alfajores (#362, #418).
- Answer 401 `CELO_ODIS_WARN_02 BAD_INPUT Missing or invalid authentication` to a request whose `account` is not a `0x` address in lower case or with a valid checksum (#317).
- Run on Node 24.22.1 and Debian trixie-slim instead of Node 18 and Alpine 3.19 (#463, #470).

### Upgrading from 3.3.3

- Set `CHAIN_ID=42220`, a setting new in 4.x. The image sets no default for it, so a combiner without it reads DEKs from Celo Sepolia's Accounts contract. On Celo Sepolia, set `CHAIN_ID=11142220`.
- Replace a container health check that runs `wget` or `nc`. The 3.3.3 image had both through Alpine's BusyBox; the Debian image has neither, nor `curl`, so such a check fails and the container stays unhealthy. Node can make the check, with the port changed if you set `SERVER_PORT`:

  ```sh
  node -e "fetch('http://localhost:8081/status').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
  ```

## 3.3.3

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [56164f9]
- Updated dependencies [3d18f26]
  - @celo/encrypted-backup@5.0.6
  - @celo/identity@5.1.2
  - @celo/phone-number-privacy-common@3.1.2

## 3.3.3-beta.0

### Patch Changes

- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [56164f9]
- Updated dependencies [3d18f26]
  - @celo/encrypted-backup@5.0.6-beta.0
  - @celo/identity@5.1.2-beta.0
  - @celo/phone-number-privacy-common@3.1.2-beta.0

## 3.3.2

### Patch Changes

- 8f95181: Upgraded Dependencies https://github.com/celo-org/social-connect/pull/144
- 8638c3a: Remove erroneos imports / dependent of @celo/phone-utils
- Updated dependencies [8f95181]
- Updated dependencies [8638c3a]
- Updated dependencies [8638c3a]
  - @celo/encrypted-backup@5.0.5
  - @celo/identity@5.1.1
  - @celo/phone-number-privacy-common@3.1.1

## 3.3.1

### Patch Changes

- a55409c: Include all metrics in new Prometheus register

## 3.3.0

### Minor Changes

- f9fcf0e3d: Update Combiner to run as a daemon and add prometheus metrics. Add /metrics endpoint to CombinerEndpoints in common pkg. Small edits to Signer to fix integration tests now that both services use Prometheus metrics.

### Patch Changes

- Updated dependencies [f9fcf0e3d]
  - @celo/phone-number-privacy-common@3.1.0

## 3.2.1

### Patch Changes

- a66c122: Updated the tracing endpoint URL.

## 3.2.0

### Minor Changes

- ffe645c: Migrated the combiner from gen1 to gen2 cloud function. This changeset overwride the previous one.

### Patch Changes

- bf1ffb5: Migrated the combiner to gen2 cloud function.

## 3.1.0

### Minor Changes

- 27b3ee6: Added a proxy functionality to the gen1 combiner, allowing it to forward any requests received to the gen2 combiner

### Patch Changes

- baee530: Removed performance observer metric for combiner endpoint latency.
