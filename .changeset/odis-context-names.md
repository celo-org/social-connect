---
'@celo/identity': major
'@celo/phone-number-privacy-monitor': patch
---

`getServiceContext` needs a context name and throws on one it does not know. It used to answer the mainnet context for a missing or unknown name, so a JavaScript caller that still passed `OdisContextName.ALFAJORES`, which is now `undefined`, queried mainnet without noticing.

- Removed: `ODIS_STAGING_CONTEXT` and `OdisContextName.STAGING`. The staging combiner no longer runs. The monitor loses its staging deploy target, and its load test no longer accepts `staging`.
