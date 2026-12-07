---
'@celo/identity': patch
---

The error for a phone number that is not in E.164 format no longer contains the number, because callers may log or report the message. It reads `Invalid phone number, expected E.164 format`.
