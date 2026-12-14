# SocialConnect Overview

An orientation to the protocol and a step-by-step walkthrough of how a phone number becomes a
public, unguessable on-chain identifier. For the reference material, see
[protocol.md](protocol.md) (registry, issuers, registration and lookup APIs) and
[privacy.md](privacy.md) (SDK usage, authentication, runtime environments).

## Table of contents

- [The problem](#the-problem)
- [The three moving parts](#the-three-moving-parts)
- [What happens to your phone number, step by step](#what-happens-to-your-phone-number-step-by-step)
  - [Step 1 — Add a prefix](#step-1--add-a-prefix)
  - [Step 2 — Blind it](#step-2--blind-it)
  - [Step 3 — Send it to ODIS](#step-3--send-it-to-odis)
  - [Step 4 — Unblind](#step-4--unblind)
  - [Step 5 — Derive the pepper](#step-5--derive-the-pepper)
  - [Step 6 — Hash number and pepper into the public identifier](#step-6--hash-number-and-pepper-into-the-public-identifier)
- [Why an attacker is stuck](#why-an-attacker-is-stuck)
- [What the protocol does not hide](#what-the-protocol-does-not-hide)
- [Where the Rust services fit](#where-the-rust-services-fit)

## The problem

You want to send money to `+41791234567`, but the chain only knows addresses. So you need a public
mapping from phone number to address, without publishing everyone's phone number on a public ledger.

## The three moving parts

**1. The on-chain registry, `FederatedAttestations.sol`**

Not in this repo; deployed addresses are listed in [protocol.md](protocol.md#smart-contract-addresses).
It stores rows of `(identifier, issuer, account)`. Anyone can become an issuer. There is no global
notion of truth: when you look up an identifier you also pass the list of issuers *you* trust, and
you get back only their attestations. Federated, not authoritative.

**2. ODIS, the obfuscation service**

`rust/signer` and `rust/combiner`; the TypeScript signer and combiner they replace are released
from the `release/odis-ts-4.x` branch. The registry never stores your phone number, it stores a
hash of it. A plain hash would be useless for privacy, since there are only about 10^10 phone
numbers and anyone can build a rainbow table in an afternoon. ODIS hands out a per-identifier
secret salt, the **pepper**, that makes the hash unguessable. ODIS is the interesting part, and it
is what the rest of this document is about.

**3. The SDK**

`packages/identity`, published as `@celo/identity`. The client library that does the blinding,
calls ODIS, and derives the final identifier.

The whole flow in one sentence: an issuer verifies you own your phone number by whatever means it
likes (usually an SMS code), asks ODIS for the obfuscated identifier, and writes
`(obfuscatedIdentifier -> yourAddress)` to the registry. A sender's wallet later runs the same
obfuscation on the number it was given and looks up the result.

## What happens to your phone number, step by step

Three concepts to hold onto:

- **Pepper** — a secret salt for your specific phone number. The same number always yields the same pepper.
- **ODIS** — a set of independently operated servers that can compute your pepper but must never learn your phone number.
- **Blinding** — a way to hand ODIS your number wearing a disguise only you can remove.

### Step 1 — Add a prefix

`+12345678901` becomes `tel://+12345678901`.

Your Twitter handle and your Instagram handle might both be `@paul`. The prefix stops them
collapsing into the same identifier. See `getPrefixedIdentifier` in
`packages/identity/src/odis/identifier-hash.ts`.

One quirk: for phone numbers the prefix is *not* included at the blinding step, only later at the
hashing step. That is ASv1 backwards compatibility (`getBlindedIdentifier` in
`packages/identity/src/odis/identifier.ts`).

### Step 2 — Blind it

Pick a secret `r`. Instead of sending your number to ODIS, send a mathematically scrambled version
of it. ODIS sees a meaningless point on an elliptic curve and cannot recover your number. With a
fresh random `r` for every request, it cannot even tell whether two requests are for the same
number; step 3 explains why the SDK usually derives `r` from a fixed key instead.

The trick that makes this work is that BLS signatures are homomorphic. If ODIS signs your disguised
number, you can strip the disguise off the *signature* afterwards and end up with exactly the
signature ODIS would have produced on the bare number. ODIS signs something it cannot read, and you
get a result it never saw.

Think of a document in a carbon-paper-lined envelope. The signer signs the outside. The signature
bleeds through onto the document. Open the envelope and you hold a signed document, and the signer
never read a word of it.

### Step 3 — Send it to ODIS

You send the blinded blob to the **combiner** (`rust/combiner`), which fans it out to several
independent **signers** run by different organisations. Each signer holds only a *share* of the
master key and returns a *partial* signature over the blinded blob. That is
`compute_blinded_signature` in `rust/signer/src/crypto.rs`.

The combiner needs `threshold`-many partials to reconstruct the full signature, verifies the
result, and returns it (`combine` in `rust/combiner/src/signature.rs`). No single operator can
compute peppers alone, so no single operator can go and brute-force the phone book.

Two separate protections operate at this step:

- **Nobody sees your number.** Blinding handles that.
- **Enumerating numbers costs money.** Quota handles that. Each requesting account has a quota
  derived from the cUSD it has paid into the `OdisPayments` contract, 0.001 cUSD per query by
  default (`calculate_quota` in `rust/signer/src/account_service/client.rs`). Signers track used
  quota per account in their database. An exact repeat of an earlier request from the same account
  costs no extra quota (`sign` in `rust/signer/src/handlers.rs`).

Requests are authenticated with a signature from either your wallet key (EIP-191) or a registered
Data Encryption Key (DEK); see `rust/common/src/auth.rs`. The DEK is preferred: it is not the key
that holds your funds, and the SDK derives `r` from it. The same number then always yields the same
blinded query, so a repeat counts as a duplicate and stays free (`getObfuscatedIdentifier` in
`packages/identity/src/odis/identifier.ts`). ODIS can see that one account asked for the same
number twice, but not which number it was.

### Step 4 — Unblind

You remove your secret `r` from the returned signature. You now hold the real BLS signature over
your phone number. It is deterministic: the same phone number always produces the same signature,
for anyone, anywhere. That property is what makes lookups possible at all.

### Step 5 — Derive the pepper

SHA-256 the signature, base64-encode it, keep the first 13 characters. About 78 bits of secret.
See `getPepperFromThresholdSignature` in `packages/identity/src/odis/identifier.ts`.

Worked example: `SqXDxoTdBpKH2`

### Step 6 — Hash number and pepper into the public identifier

```
sha3('tel://+12345678901' + '__' + 'SqXDxoTdBpKH2')
= 0x8b578f2053a41113066b8410ca2d952a27b5f4531838ff54ca68e7c5cc7caf47
```

That hex string is what goes on-chain. `sha3` here is Keccak-256, Solidity's `keccak256`, not the
NIST SHA3-256, which gives a different result. See `getIdentifierHash` in
`packages/identity/src/odis/identifier-hash.ts`.

Non-phone identifiers hash the prefixed identifier first and then append the pepper, because handles
can contain the `__` separator. Phone numbers skip that inner hash for backwards compatibility. Same
function.

## Why an attacker is stuck

They see `0x8b57...` on-chain. To reverse it they need the pepper. To get the pepper for a candidate
number they must ask ODIS, which charges each query against quota the account has paid for, and
would require compromising a threshold of independently operated signers to bypass. Guessing a
78-bit pepper offline is not on the table. So instead of 10 billion cheap offline guesses, an
attacker faces 10 billion paid online queries, about 10 million cUSD at the default price.

## What the protocol does not hide

Anyone who *already knows* your phone number can derive your identifier and find your address. That
is the point of the system, not a flaw in it. What is protected is bulk deanonymisation: you cannot
start from the public ledger and work backwards to phone numbers.

## Where the Rust services fit

`rust/signer` and `rust/combiner` reimplement the server side of step 3: partial signing, quota
accounting and authentication in the signer, collecting and combining the partials in the
combiner. The blinding, unblinding and pepper derivation all happen in the client, in
`packages/identity`, and do not depend on which implementation runs the servers.
