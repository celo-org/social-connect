# @celo/phone-number-privacy-signer

## 4.0.8

### Patch Changes

- Update the container runtime to Node 24.24.0, including the December 2026 Node.js security fixes and OpenSSL 3.5.10. Rebuild and redeploy the image to apply the fixes.

## 4.0.7

### Patch Changes

- Remove the e2e quota bypass. An account with no quota left always gets 403 `CELO_ODIS_WARN_03 QUOTA Requester exceeded service query quota`, and every new request counts against quota, whatever its `sessionID` (#508).
- Stop reading `TEST_QUOTA_BYPASS_PERCENTAGE`. A deployment that still sets it starts as before (#508).
- Remove the `test_quota_bypassed_requests` counter. Dashboards and alerts that query it lose the series (#508).

## 4.0.6

### Patch Changes

- Start without compiling TypeScript. `yarn start:docker` and `yarn start:docker:tracing` run the build the image already holds, so a pod no longer spends one to two minutes and up to 1.5 GiB of memory on `tsc` at every start (#493).
- Keep only production dependencies in the image. TypeScript, Jest and ts-node are no longer installed (#493).
- The image works with charts that run `sleep 60; yarn start:docker` and with those that run `exec node dist/index.js` (celo-org/charts#594). A probe `initialDelaySeconds` that waited for the start-time compile can be lowered.

## 4.0.5

### Patch Changes

- Update body-parser to 1.20.9 and 2.4.0, fixing a denial of service through compressed requests (CVE-2026-111181, GHSA-27r3-jxmh-p828) (#488).
- Update the container runtime to Node 24.22.3 (#486).

## 4.0.4

### Patch Changes

- Update `node-forge` to 1.4.3, fixing resource exhaustion in `asn1.fromDer` (CVE-2026-119191, GHSA-rhr8-3pm8-cq29) (#483).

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

- Report version 4.0.1 in `/status` and in answers. 4.0.0 reported 3.1.2 unless `DEPLOYED_SIGNER_SERVICE_VERSION` was set (#476).

## 4.0.0

### Major Changes

- Read accounts and quota from the chain through viem instead of ContractKit (#317).
- Add the setting `CHAIN_ID`. It picks the Accounts and OdisPayments contracts the signer reads: `42220` for mainnet, `11142220` for Celo Sepolia. Any other value uses Celo Sepolia's contracts (#362).
- Support Celo Sepolia in place of Alfajores (#362, #418).
- viem refuses an `account` that is not a `0x` address in lower case or with a valid checksum, so the signer answers such a request with 500 `CELO_ODIS_ERR_27 NODE_ERR Failed to read user's DEK from full-node` (#317).
- Run on Node 24.22.1 and Debian trixie-slim instead of Node 18 and Alpine 3.19 (#463, #470).

### Upgrading from 3.1.2

- Set `CHAIN_ID=42220`, a setting new in 4.x. On Celo Sepolia, set `CHAIN_ID=11142220`.
- Replace a container health check that runs `wget` or `nc`. The 3.1.2 image had both through Alpine's BusyBox; the Debian image has neither, nor `curl`, so such a check fails and the container stays unhealthy. Node can make the check, with the port changed if you set `SERVER_PORT`:

  ```sh
  node -e "fetch('http://localhost:8080/status').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
  ```

## 3.1.2

### Patch Changes

- 14269eb: Updated the e2e test script.
- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [3d18f26]
  - @celo/phone-number-privacy-common@3.1.2

## 3.1.2-beta.0

### Patch Changes

- 14269eb: Updated the e2e test script.
- 8804b67: Upgrade @celo/\*\* dependencies to latest release
- 3d18f26: Update package dependencies to reduce CVEs
- Updated dependencies [8804b67]
- Updated dependencies [687607a]
- Updated dependencies [3d18f26]
  - @celo/phone-number-privacy-common@3.1.2-beta.0

## 3.1.1

### Patch Changes

- 8f95181: Upgraded Dependencies https://github.com/celo-org/social-connect/pull/144
- Updated dependencies [8f95181]
- Updated dependencies [8638c3a]
  - @celo/phone-number-privacy-common@3.1.1

## 3.1.0

### Minor Changes

- f9fcf0e3d: Update Combiner to run as a daemon and add prometheus metrics. Add /metrics endpoint to CombinerEndpoints in common pkg. Small edits to Signer to fix integration tests now that both services use Prometheus metrics.

### Patch Changes

- Updated dependencies [f9fcf0e3d]
  - @celo/phone-number-privacy-common@3.1.0
