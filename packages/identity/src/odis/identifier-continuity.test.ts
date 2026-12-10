import { WasmBlsBlindingClient } from './bls-blinding-client'
import { getBlindedIdentifier, getIdentifierHash, IdentifierPrefix } from './identifier'

/**
 * These tests pin what @celo/identity 5.x computed for one phone number, so that a major upgrade
 * cannot break identifier continuity: existing attestations are stored under the identifier hash,
 * and a client that computes another hash no longer finds them. The pepper ODIS answers for this
 * number is checked against live ODIS in e2e/combiner/pnp.test.ts.
 */
describe('identifier continuity with @celo/identity 5.x', () => {
  const phoneNumber = '+14155550000'

  it('blinds the phone number as 5.x did', async () => {
    const seed = Buffer.from(
      '44714c0a2b2bacec757a67822a4fbbdfe043cca8c6ae936545ef992f246df1a9',
      'hex',
    )
    await expect(
      getBlindedIdentifier(
        phoneNumber,
        IdentifierPrefix.PHONE_NUMBER,
        new WasmBlsBlindingClient(''),
        seed,
      ),
    ).resolves.toBe('fuN6SmbxkYBqVbKZu4SizdyDjavNLK/XguIlwsWUhsWA0hQDoZtsZjQCbXqTnUiA')
  })

  it('hashes the phone number and its pepper as 5.x did', () => {
    expect(getIdentifierHash(phoneNumber, IdentifierPrefix.PHONE_NUMBER, 'Pi4Z1NQnfsdvJ')).toBe(
      '0xf82c6272fd57d3e5d4e291be16b3ebac5c616084a5e6f3730c73f62efd39c6ae',
    )
  })
})
