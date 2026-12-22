import { secp256k1 } from '@noble/curves/secp256k1'
import { getMessageDigest } from './protocol/authentication'
import {
  getServiceContext,
  OdisContextName,
  ODIS_CELO_SEPOLIA_CONTEXT,
  ODIS_MAINNET_CONTEXT,
  signWithRawKey,
} from './query'

const rawKey = '41e8e8593108eeedcbded883b8af34d2f028710355c57f4c10a056b72486aa04'

describe(signWithRawKey, () => {
  const publicKey = secp256k1.getPublicKey(BigInt('0x' + rawKey))
  // lowS: false, because signWithRawKey keeps an s in the upper half of the curve order, which
  // noble's verifier refuses by default.
  const isValid = (digest: string, sig: string) =>
    secp256k1.verify(Uint8Array.from(JSON.parse(sig)), Buffer.from(digest, 'hex'), publicKey, {
      lowS: false,
    })

  it('Signs message digest', async () => {
    const msg = `${'a'.repeat(64)} + ${'b'.repeat(16)}`

    expect(isValid(getMessageDigest(msg), signWithRawKey(msg, rawKey))).toBe(true)
  })

  it('Signs full message', async () => {
    const msg1 = `${'a'.repeat(64)} + ${'b'.repeat(16)}`
    const msg2 = `${'a'.repeat(64)} + ${'c'.repeat(16)}`

    const sig1 = signWithRawKey(msg1, rawKey)
    const sig2 = signWithRawKey(msg2, rawKey)

    const msgDigest1 = getMessageDigest(msg1)
    const msgDigest2 = getMessageDigest(msg2)
    expect(isValid(msgDigest1, sig1)).toBe(true)
    expect(isValid(msgDigest2, sig2)).toBe(true)
    expect(isValid(msgDigest1, sig2)).toBe(false)
    expect(isValid(msgDigest2, sig1)).toBe(false)
  })
})

describe('getServiceContext', () => {
  it('answers the context of each name', () => {
    expect(getServiceContext(OdisContextName.CELO_SEPOLIA)).toBe(ODIS_CELO_SEPOLIA_CONTEXT)
    expect(getServiceContext(OdisContextName.MAINNET)).toBe(ODIS_MAINNET_CONTEXT)
  })

  it('throws on a missing or removed name instead of answering mainnet', () => {
    // What JavaScript callers pass for OdisContextName.ALFAJORES and OdisContextName.STAGING.
    expect(() => getServiceContext(undefined as unknown as OdisContextName)).toThrow(
      new Error('Unknown ODIS context name undefined, expected one of: mainnet, celo-sepolia'),
    )
    expect(() => getServiceContext('staging' as OdisContextName)).toThrow(
      new Error('Unknown ODIS context name staging, expected one of: mainnet, celo-sepolia'),
    )
  })
})
