# SocialConnect

*For Dev Setup see [CONTRIBUTING.MD](.github/CONTRIBUTING.md)*

SocialConnect is an open source protocol that maps off-chain personal **identifiers** (such as phone numbers, twitter handles, etc.) to on-chain account **addresses**. This enables a convenient and interoperable user experience for use cases such as:

- payments - send money directly to your friend's phone number!
- social discovery - find someone's account based on their twitter!
- any other identity applications!

Here is a short demo of a payment from a [Kaala](https://kaala.app/) wallet user to a [Libera](https://medium.com/impactmarket/ready-to-unlock-your-potential-meet-libera-your-new-crypto-wallet-d1053f917b95) wallet user, with only a phone number:

[<img width="800" alt="image" src="https://user-images.githubusercontent.com/46296830/207285114-6ef73be4-10f2-4afc-a066-811e1f3e1042.png">](https://www.loom.com/share/8afddd73ba324ec18aeb63fc96d568f9)

## Introduction to SocialConnect

[![Introduction to SocialConnect](https://img.youtube.com/vi/XO_33vb45V4/0.jpg)](https://www.youtube.com/watch?v=XO_33vb45V4)

## 🛠 How it Works

SocialConnect uses a federated model, meaning that anyone has the power to be an **issuer** of attestation mappings. Issuers have the freedom to decide how to verify that the user actually has ownership of their identifier. After verification, issuers register the mapping as an attestation to the [on-chain smart contract registry](https://github.com/celo-org/celo-monorepo/blob/master/packages/protocol/contracts/identity/FederatedAttestations.sol). Attestations are stored under the issuer that registered them. When looking up attestations, we then have to decide which issuers are trusted.

Here are some active issuers verifying and registering attestations:

| Issuer Name | Address                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| Kaala       | `0x6549aF2688e07907C1b821cA44d6d65872737f05` (mainnet)                                                          |
| Libera      | `0x388612590F8cC6577F19c9b61811475Aa432CB44` (mainnet) |

Off-chain identifiers, originally in plaintext, are obfuscated before they are used in on-chain attestations to ensure user privacy and security. This is done with the help of the [Oblivious Decentralized Identifier Service (**ODIS**)](https://docs.celo.org/protocol/identity/odis). The details of the obfuscation process and how to interact with ODIS are described in the [docs about privacy](docs/privacy.md).

### Want a more profound understanding?

We've made a mini-series to explain you:

- [Celo Spark: SocialConnect Mini-Series (1/3) — What Is It?](https://www.youtube.com/watch?v=a_756GRPcV4&list=PLsQbsop73cfErtQwacE4WgqQwoVcLvLZS&index=1)
- [Celo Spark: SocialConnect Mini-Series (2/3) — How Does It Works?](https://www.youtube.com/watch?v=bzZbfoPLYM4&list=PLsQbsop73cfErtQwacE4WgqQwoVcLvLZS&index=2)
- [Celo Spark: SocialConnect Mini-Series (3/3) — Coding Session](https://www.youtube.com/watch?v=qrIHC496avs&list=PLsQbsop73cfErtQwacE4WgqQwoVcLvLZS&index=3)

## 🧑‍💻 Quickstart

The following steps use the  [Viem](https://viem.sh) to quickly set you up to play around with the protocol. If you would like to use a different library instead, please refer to the [example scripts](docs/examples/).

1. Add the [`@celo/identity`](https://www.npmjs.com/package/@celo/identity) package into your project.

    ```console
    npm install @celo/identity
    ```

2. Set up your issuer (read "Authentication" section in [privacy.md](docs/privacy.md#authentication)), which is the account registering attestations. When a user requests for the issuer to register an attestation, the issuer should [verify](docs/protocol.md#verification) somehow that the user owns their identifier (ex. SMS verification for phone number identifiers).

    ```ts
    import { createWalletClient, http, publicActions, type Address, type Hex } from "viem";
    import { celoSepolia } from "viem/chains";
    import { privateKeyToAccount } from "viem/accounts";

    // the issuer is the account that is registering the attestation
    const ISSUER_PRIVATE_KEY: Hex = "0x...";

    // Celo Sepolia client that signs with the issuer's key and also reads contracts
    const viemClient = createWalletClient({
      account: privateKeyToAccount(ISSUER_PRIVATE_KEY),
      transport: http(),
      chain: celoSepolia,
    }).extend(publicActions);
    const issuerAddress = viemClient.account.address;

    // information provided by user, issuer should confirm they do own the identifier
    const userPlaintextIdentifier = "+12345678910";
    const userAccountAddress: Address = "0x...";

    // time at which issuer verified the user owns their identifier, in seconds
    const attestationVerifiedTime = BigInt(Math.floor(Date.now() / 1000));
    ```

3. Check and top up [quota for querying ODIS](docs/privacy.md#rate-limit) if necessary.

    ```ts
    import { odisPaymentsABI, stableTokenABI } from "@celo/abis";
    import { OdisUtils } from "@celo/identity";
    import { AuthSigner, OdisContextName } from "@celo/identity/lib/odis/query";
    import { parseEther } from "viem";

    // authSigner provides information needed to authenticate with ODIS
    const authSigner: AuthSigner = {
        authenticationMethod: OdisUtils.Query.AuthenticationMethod.WALLET_KEY,
        // Signs with the client's own account. Passing the address as `account` here would make
        // viem ask the RPC node to sign, which public nodes refuse.
        sign191: ({ message }) => viemClient.signMessage({ message }),
    };
    // serviceContext provides the ODIS endpoint and public key
    const serviceContext = OdisUtils.Query.getServiceContext(
        OdisContextName.CELO_SEPOLIA
    );

    // check existing quota on issuer account
    const { remainingQuota } = await OdisUtils.Quota.getPnpQuotaStatus(
        issuerAddress,
        authSigner,
        serviceContext
    );

    // if needed, approve and then send payment to OdisPayments to get quota for ODIS
    if (remainingQuota < 1) {
        // Celo Sepolia addresses
        const CUSD_ADDRESS = "0xEF4d55D6dE8e8d73232827Cd1e9b2F2dBb45bC80";
        const ODIS_PAYMENTS_ADDRESS = "0x96AfaE75F12A759c1dFB364ce93548c3Bd242D58";
        const ONE_CENT_CUSD = parseEther("0.01");
        const approval = await viemClient.writeContract({
            address: CUSD_ADDRESS,
            abi: stableTokenABI,
            functionName: "increaseAllowance",
            args: [ODIS_PAYMENTS_ADDRESS, ONE_CENT_CUSD],
        });
        await viemClient.waitForTransactionReceipt({ hash: approval });
        const payment = await viemClient.writeContract({
            address: ODIS_PAYMENTS_ADDRESS,
            abi: odisPaymentsABI,
            functionName: "payInCUSD",
            args: [issuerAddress, ONE_CENT_CUSD],
        });
        await viemClient.waitForTransactionReceipt({ hash: payment });
    }
    ```

4. Derive the obfuscated identifier from your plaintext identifier. Refer to documentation on the [ODIS SDK](docs/privacy.md#using-the-sdk) for detailed explanations on these parameters and steps.

    ```typescript
    // get obfuscated identifier from plaintext identifier by querying ODIS
    const { obfuscatedIdentifier } =
        await OdisUtils.Identifier.getObfuscatedIdentifier(
            userPlaintextIdentifier,
            OdisUtils.Identifier.IdentifierPrefix.PHONE_NUMBER,
            issuerAddress,
            authSigner,
            serviceContext
        );
    ```

5. Register an attestation mapping between the obfuscated identifier and an account address in the `FederatedAttestations` contract. This attestation is associated under the issuer. See [docs](docs/protocol.md#registration) for more info.

    ```typescript
    import { federatedAttestationsABI } from "@celo/abis";

    // Celo Sepolia, see docs/protocol.md for mainnet
    const FEDERATED_ATTESTATIONS_ADDRESS = "0xb0Fe4466f288A3BbE5C2736B081B2021080DF703";

    // upload identifier <-> address mapping to onchain registry
    await viemClient.writeContract({
        address: FEDERATED_ATTESTATIONS_ADDRESS,
        abi: federatedAttestationsABI,
        functionName: "registerAttestationAsIssuer",
        args: [obfuscatedIdentifier as Hex, userAccountAddress, attestationVerifiedTime],
    });
    ```

6. Look up the account addresses owned by an identifier, as attested by the issuers that you trust (in this example only your own issuer), by querying the `FederatedAttestations` contract. See [docs](docs/protocol.md#lookups) for more info.

    ```ts
    const [countsPerIssuer, accounts] = await viemClient.readContract({
        address: FEDERATED_ATTESTATIONS_ADDRESS,
        abi: federatedAttestationsABI,
        functionName: "lookupAttestations",
        args: [obfuscatedIdentifier as Hex, [issuerAddress]],
    });

    console.log(accounts);
    ```

## 🚀 Examples

|                                             Type                                              |
| :-------------------------------------------------------------------------------------------: |
|                            [Viem](docs/examples/viem.ts)                             |
|         [NextJS based web app (Phone Number)](https://github.com/celo-org/emisianto)          |
|         [NextJS based templated](https://github.com/celo-org/socialconnect-template)          |
| [React Native App (Phone Number)](https://github.com/celo-org/SocialConnect-ReactNative-Demo) |
|      [NextJS based web app (Twitter)](https://github.com/celo-org/SocialConnect-Twitter)      |
| [Server side NextJS (Twitter)](https://github.com/celo-org/SocialConnect-Twitter-Server-Side) |

<!-- -   [viem](https://viem.sh) (see [`examples/viem.ts`](examples/viem.ts)),
-   [ethers.js](https://ethers.org/) (see [`examples/ethers.ts`](examples/ethers.ts)), and
-   [web3.js](https://web3js.readthedocs.io/en/v1.8.1/) (see [`examples/web3.ts`](examples/web3.ts)). -->

The [Runtime Environments section](docs/privacy.md#runtime-environments) shows instructions for using SocialConnect with:

- [NodeJS](https://nodejs.org) (see [Runtime Environments > Node](docs/privacy.md#node)),
- [React Native](https://www.google.com/url?sa=t&rct=j&q=&esrc=s&source=web&cd=&cad=rja&uact=8&ved=2ahUKEwiK9paNjYH9AhUIesAKHQZ1CvYQFnoECA0QAQ&url=https%3A%2F%2Freactnative.dev%2F&usg=AOvVaw3N725EvNXK2_crezzoIs9d) (see [Runtime Environments > React Native](docs/privacy.md#react-native)), and
- Web (see [Runtime Environments > Web](docs/privacy.md#web))
<!--
The [emisianto web app](https://emisianto.vercel.app/) is a sample implementation of a phone number issuer. The code is hosted at [celo-org/emisianto](https://github.com/celo-org/emisianto). -->

<img width="500" alt="image" src="https://user-images.githubusercontent.com/46296830/205343775-60e429ea-f5e5-42b2-9474-8ca7dfe842cc.png">

## 🐦 Using Twitter / X Identifiers

The Quickstart above uses a phone number (`+12345678910`) as the `userPlaintextIdentifier`. Twitter handles work the same way — with one important difference: **use the account's numeric user ID, not the display handle**.

```ts
// ✅ Correct — numeric user ID is stable; it never changes even if the handle does
const userPlaintextIdentifier = "1234567890";  // Twitter numeric user ID
const prefix = OdisUtils.Identifier.IdentifierPrefix.TWITTER; // resolves to "twit"

// ❌ Avoid — display handles can be changed or claimed by someone else
// const userPlaintextIdentifier = "alice";
```

Using the numeric ID prevents handle-squatting: if a user changes their Twitter handle, their existing attestation (registered under the numeric ID) remains valid. An attacker who later claims the old handle gets a different numeric ID and cannot inherit the attestation.

### Full example: register a Twitter attestation

```ts
import { OdisUtils } from "@celo/identity";

// Numeric user ID — fetch this from the Twitter/X API during your verification flow
const twitterUserId = "1234567890";
const userAccountAddress: Address = "0x...";
const attestationVerifiedTime = BigInt(Math.floor(Date.now() / 1000));

// Step 1: derive the obfuscated identifier via ODIS
const { obfuscatedIdentifier } =
  await OdisUtils.Identifier.getObfuscatedIdentifier(
    twitterUserId,
    OdisUtils.Identifier.IdentifierPrefix.TWITTER, // "twit"
    issuerAddress,
    authSigner,
    serviceContext
  );

// Step 2: register on-chain
await viemClient.writeContract({
  address: FEDERATED_ATTESTATIONS_ADDRESS,
  abi: federatedAttestationsABI,
  functionName: "registerAttestationAsIssuer",
  args: [obfuscatedIdentifier as Hex, userAccountAddress, attestationVerifiedTime],
});
```

### Full example: look up an address by Twitter user ID

```ts
const { obfuscatedIdentifier } =
  await OdisUtils.Identifier.getObfuscatedIdentifier(
    twitterUserId,                                  // numeric ID, not handle
    OdisUtils.Identifier.IdentifierPrefix.TWITTER,
    issuerAddress,
    authSigner,
    serviceContext
  );

const [countsPerIssuer, accounts] = await viemClient.readContract({
  address: FEDERATED_ATTESTATIONS_ADDRESS,
  abi: federatedAttestationsABI,
  functionName: "lookupAttestations",
  // only trust attestations from issuers you control or whitelist
  args: [obfuscatedIdentifier as Hex, [issuerAddress]],
});

// accounts[0] is the on-chain address linked to this Twitter user ID
console.log(accounts);
```

> **Note:** `IdentifierPrefix.TWITTER` resolves to the string `"twit"`. The obfuscated identifier is derived as `sha3(sha3("twit://{twitterUserId}")__{pepper})`. See [`packages/identity/src/odis/identifier-hash.ts`](packages/identity/src/odis/identifier-hash.ts) for all supported prefixes.

## 📄 Documentation

For a deeper dive under the hood and specific implementation details, check out the documentation of the [protocol](docs/protocol.md) for details on how to interact with the on-chain registry, [privacy](docs/privacy.md) for how identifiers are obfuscated, and [key-setup](docs/key-setup.md) to setup your role keys to interact with the protocol.

## 🤝 Get In Touch

Interested in Integrating SocialConnect, get in touch by filling this [form](https://docs.google.com/forms/d/e/1FAIpQLSeePUyzd2VQfawO8OsXdvmut3OiyICoLPRtfNfPpvtRw3tEfw/viewform).

## 📣 Feedback

**SocialConnect is in beta**! Help us improve by sharing feedback on your experience in the Github Discussion section. You can also open an issue or a PR directly on this repo.

## FAQ

<details>
  <summary>What is a "plainTextIdentifier"?</summary>

`plainTextIdentifier` is any string of text that a user can use to identify another user.

Phone number, GitHub username, Discord handle — anything that makes it easier to represent an EVM address.

For example: Alice's phone number: `+12345678901`

For Twitter/X, use the **numeric user ID** (e.g. `"1234567890"`), not the display handle (e.g. `"alice"`). Display handles can be changed or transferred to another account; the numeric ID is permanent and prevents a new owner of a handle from inheriting existing attestations.

</details>

<details>
  <summary>What is an "obfuscatedIdentifier"?</summary>

Identifier that is used on-chain, to which the account address is mapped and used by dApps to lookup. It preserve the privacy of the user by not revealing the underlying `plainTextIdentifier`. Used for on-chain attestations, obtained by hashing the plaintext identifier, identifier prefix, and pepper using this schema: `sha3(sha3({prefix}://{plaintextIdentifier})__{pepper})`. Phone numbers skip the inner hash: `sha3(tel://{phoneNumber}__{pepper})`.

</details>

<details>
  <summary>What is an "identifier prefix"?</summary>

Identifier Prefix is used to differentiate users having same plainTextIdentifier for different purposes and composability.

For example:- Consider Alice having same username on both Twitter and Github, `alicecodes`.

How do we differentiate between Alice verified using Twitter and Github? <br>
This where `prefix` comes into play, the `plainTextIdentifier alicecodes` can be represented as `twit://alicecodes` and `github://alicecodes` this helps differentiate whether Alice was verified using Twitter or Github.

Moreover, it also helps in composability if dApps follow a standard and use prefix then the corresponding `obsfuscatedIdentifier` will be the same thus making it easier for dApps to lookup identifier verified by other issuers.

You can keep an eye on prefixes suggested by us [here](https://github.com/celo-org/social-connect/tree/main/packages/identity/src/odis/identifier-hash.ts#L25).

</details>

<details>
  <summary>What is a "pepper"?</summary>

`pepper` is a unique secret, obtained by taking the first 13 characters of the `sha256` hash of the `unblinded signature`

</details>

<details>
  <summary>What is a "unblinded signature"?</summary>

Obtained by unblinding the signature returned by ODIS which is the combined output, comprised of signature by ODIS signers.

</details>

<details>
  <summary>What is an Issuer?</summary>

Issuer is an entity that is willing to take the overhead of verifying a user's ownership of an identifier.

</details>

<details>
  <summary>Does Issuer need to pay for gas?</summary>

For lookup there is no requirement for gas, assuming that the `obfuscatedIdentifier` to be used for lookup is available.

For registering attestations it is optional, once the `obfuscatedIdentifier` is obtained issuer can decide whether to just sign the attestation and provide it back to the user which will then **use its own funds for gas for registering itself** or the `issuer` can perform the transaction which will require the issuer to pay for gas.

</details>

<details>
  <summary>Does Issuer need to have ODIS quota?</summary>

Yes, Issuer needs to have ODIS Quota to register and lookup users.

</details>

<details>
  <summary>What is cost to register a user?</summary>
  With 10 cUSD worth of ODIS quota you can attest 10,000 users!

</details>

<details>
  <summary>Can I just lookup users and not register them?</summary>
  Yes, you can lookup users under other Issuers. By doing this, you are trusting that the Issuer took care about verifying that the identifier does actually belong to the user.

You might want to do this if you don't want to create a registry of your own and use an already existing registry created by other Issuers.

</details>

<details>
  <summary>Can anyone become an Issuer?</summary>
  Yes, SocialConnect is open for all. Anyone can become an Issuer

</details>

<details>
<summary>What are some security & trust assumptions differences between the ASv1 vs. Social Connect?</summary>

| ASv1                                                    | SocialConnect                                                                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Phone number verified by 3 randomly selected validators | Phone number verified by issuer (no guarantee about authenticity or quality of verification), app developers choose who to trust |
| Single root of trust = Collective of Validators         | Many roots of trust = Respective attestation issuer that verified phone number                                                   |

</details>

<details>

<summary>What's the best way to map an address returned by lookupAttestations to the issuer? </summary>

```sol
function lookupAttestations(bytes32 identifier, address[] calldata trustedIssuers)
    external
    view
    returns (
      uint256[] memory countsPerIssuer,
      address[] memory accounts,
      address[] memory signers,
      uint64[] memory issuedOns,
      uint64[] memory publishedOns
    )
```

`lookupAttestations` returns 4 arrays, depending on the order `trustedIssuers` was provided respectively the return values are returned.

For example:-

if trustedIssuers = [I1, I2, ...]
then countsPerIssuer = [CI1, CI2, ...] where CIx = number of accounts attested under the Xth issuer

</details>

<details>
<summary>Is there a convention for phone number format?</summary>

Yes, the SDK function `getObfuscatedIdentifier` will only accept E164 formatted phone numbers.

</details>

<details>
<summary>What are the security best practices for social identifiers (Discord, Telegram, GitHub)?</summary>

When mapping social media platforms (e.g., Discord, Telegram, GitHub, Twitter), developers must be careful about handle mutability.

Unlike phone numbers or email addresses, usernames/handles on platforms like Discord, Telegram, GitHub, and Twitter can be changed by users. If a user changes their handle, their old handle becomes available for anyone else to claim. If your system registers attestations using mutable handles (e.g., `telegram://@username` or `discord://username`), a new user claiming that old handle will resolve to the previous owner's registered wallet address.

**Best Practices:**
1. **Use Immutable Numeric IDs**: Always use the platform's unique, immutable, numeric user/snowflake ID instead of the display name or handle:
   - **Discord**: Use the Discord Snowflake ID (e.g., `discord://123456789012345678`).
   - **Telegram**: Use the Telegram numeric user ID (e.g., `telegram://55394921`).
   - **GitHub**: Use the GitHub numeric user ID (e.g., `github://1827364`).
2. **Lookup Resolvers**: During registration and lookup, query the platform's API to resolve the current handle to the numeric ID, or verify the user's oauth/auth token which returns their immutable numeric ID.

</details>