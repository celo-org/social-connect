---
'@celo/identity': major
---

`@celo/identity` holds the identifier prefixes and the identifier hash, and does not depend on `@celo/odis-identifiers`, which gets no further releases. Import `IdentifierPrefix`, `getPrefixedIdentifier`, `getIdentifierHash` and `PEPPER_SEPARATOR` from `@celo/identity` as `OdisUtils.Identifier.<name>`, or from the deep path `@celo/identity/lib/odis/identifier`.

`getIdentifierHash` in `@celo/identity` takes `(plaintextIdentifier, identifierPrefix, pepper)` and supplies the hash function, `soliditySha3`, itself. The function of the same name in `@celo/odis-identifiers` takes the hash function as its first parameter.

Code that needs only these four names, such as a browser bundle that used `@celo/odis-identifiers` because it had no dependencies, can import them from `@celo/identity/lib/odis/identifier-hash`. That module imports nothing, and its `getIdentifierHash` keeps the old signature, with the hash function first. The two paths above also load the BLS client, `@celo/utils` and Node's `crypto`.
