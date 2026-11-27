---
'@celo/phone-number-privacy-signer': patch
'@celo/phone-number-privacy-monitor': patch
---

Remove the signer's e2e quota bypass: `TEST_QUOTA_BYPASS_PERCENTAGE` is no longer read, the `test_quota_bypassed_requests` metric is gone, and the monitor's load test loses its `--bypassQuota` option.
