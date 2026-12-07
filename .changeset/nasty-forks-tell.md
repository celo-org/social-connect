---
"@celo/identity": major
---

`WalletKeySigner` takes a `sign191` function instead of a ContractKit instance, and `@celo/identity` no longer depends on `@celo/contractkit`. `sign191` gets the request body as `message` and the requesting address as `account`, and returns the body's EIP-191 signature by that account's key, as `signMessage` in viem does.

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
