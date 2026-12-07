---
'@celo/identity': patch
---

`@celo/identity` depends on `@celo/utils` 8.0.3 exactly. Its `soliditySha3` makes the identifier hashes, and the rewrite of `soliditySha3` on `@celo/utils`' development branch, not yet released, hashes strings that begin or end with a zero byte differently. A release of it as 8.x would otherwise change those hashes without notice.
