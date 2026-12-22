import { Hex } from 'viem'
import { BlsBlindingClient, WasmBlsBlindingClient } from './bls-blinding-client'
import {
  getBlindedIdentifier,
  getBlindedIdentifierSignature,
  getObfuscatedIdentifier,
  getObfuscatedIdentifierFromSignature,
  getPepperFromThresholdSignature,
  IdentifierPrefix,
} from './identifier'
import { CombinerEndpoint, KEY_VERSION_HEADER } from './protocol'
import {
  AuthenticationMethod,
  EncryptionKeySigner,
  ErrorMessages,
  OdisError,
  OdisErrorCode,
  ServiceContext,
} from './query'

jest.mock('./bls-blinding-client', () => {
  class WasmBlsBlindingClient {
    blindMessage = (m: string) => m
    unblindAndVerifyMessage = (m: string) => m
  }
  return {
    WasmBlsBlindingClient,
  }
})

const mockOffchainIdentifier = 'twitterHandle'
const mockAccount = '0x0000000000000000000000000000000000007E57'
const expectedIdentifierHash = '0x8d1f580d4e49568883df9092285c0f8336e50d592b944607a613aff804e0b48f'
const expectedPepper = 'nHIvMC9B4j2+H'

const serviceContext: ServiceContext = {
  odisUrl: 'https://mockodis.com',
  odisPubKey:
    '7FsWGsFnmVvRfMDpzz95Np76wf/1sPaK0Og9yiB+P8QbjiC8FV67NBans9hzZEkBaQMhiapzgMR6CkZIZPvgwQboAxl65JWRZecGe5V3XO4sdKeNemdAZ2TzQuWkuZoA',
}
const endpoint = serviceContext.odisUrl + CombinerEndpoint.PNP_SIGN
const rawKey = '41e8e8593108eeedcbded883b8af34d2f028710355c57f4c10a056b72486aa04'

const authSigner: EncryptionKeySigner = {
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
  rawKey,
}

const signatureAnswer = {
  success: true,
  signature: '0Uj+qoAu7ASMVvm6hvcUGx2eO/cmNdyEgGn0mSoZH8/dujrC1++SZ1N6IP6v2I8A',
  performedQueryCount: 5,
  totalQuota: 10,
  version: '',
}

// The mocked client blinds a message to itself, so ODIS is asked to sign the prefixed identifier.
const twitterRequestBody = {
  account: mockAccount,
  blindedQueryPhoneNumber: Buffer.from('twit://twitterHandle').toString('base64'),
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
}

// The arguments of a `fetch` call that posts `body` to the sign endpoint.
const signRequest = (body: object) => [
  endpoint,
  expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }),
]

describe(getObfuscatedIdentifier, () => {
  describe('Retrieves a pepper correctly', () => {
    it('Using EncryptionKeySigner', async () => {
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(signatureAnswer))

      const blsBlindingClient = new WasmBlsBlindingClient(serviceContext.odisPubKey)
      const base64BlindedMessage = await getBlindedIdentifier(
        mockOffchainIdentifier,
        IdentifierPrefix.TWITTER,
        blsBlindingClient,
      )
      const base64BlindSig = await getBlindedIdentifierSignature(
        mockAccount,
        authSigner,
        serviceContext,
        base64BlindedMessage,
      )
      const base64UnblindedSig = await blsBlindingClient.unblindAndVerifyMessage(base64BlindSig)

      await expect(
        getObfuscatedIdentifier(
          mockOffchainIdentifier,
          IdentifierPrefix.TWITTER,
          mockAccount,
          authSigner,
          serviceContext,
        ),
      ).resolves.toMatchObject({
        plaintextIdentifier: mockOffchainIdentifier,
        pepper: expectedPepper,
        obfuscatedIdentifier: expectedIdentifierHash,
        unblindedSignature: base64UnblindedSig,
      })
      expect(fetchSpy.mock.calls).toEqual([
        signRequest(twitterRequestBody),
        signRequest(twitterRequestBody),
      ])
    })

    it('Preblinding the off-chain identifier', async () => {
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(signatureAnswer))

      const blsBlindingClient = new WasmBlsBlindingClient(serviceContext.odisPubKey)
      const base64BlindedMessage = await getBlindedIdentifier(
        mockOffchainIdentifier,
        IdentifierPrefix.TWITTER,
        blsBlindingClient,
      )

      const base64BlindSig = await getBlindedIdentifierSignature(
        mockAccount,
        authSigner,
        serviceContext,
        base64BlindedMessage,
      )

      const obfuscatedIdentifierDetails = await getObfuscatedIdentifierFromSignature(
        mockOffchainIdentifier,
        IdentifierPrefix.TWITTER,
        base64BlindSig,
        blsBlindingClient,
      )

      expect(obfuscatedIdentifierDetails.obfuscatedIdentifier).toEqual(expectedIdentifierHash)
      expect(obfuscatedIdentifierDetails.pepper).toEqual(expectedPepper)
      expect(fetchSpy.mock.calls).toEqual([signRequest(twitterRequestBody)])
    })
  })

  // TypeScript refuses an account typed string; plain JavaScript sends it as it is.
  it('takes an Address account and answers a Hex obfuscatedIdentifier and the signature', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(signatureAnswer))
    const account: string = mockAccount

    const details = await getObfuscatedIdentifier(
      mockOffchainIdentifier,
      IdentifierPrefix.TWITTER,
      // @ts-expect-error an account typed string
      account,
      authSigner,
      serviceContext,
    )

    // These compile only while the fields are typed `Hex` and `string`, not `string | undefined`.
    const obfuscatedIdentifier: Hex = details.obfuscatedIdentifier
    const unblindedSignature: string = details.unblindedSignature
    expect(obfuscatedIdentifier).toMatch(/^0x[0-9a-f]{64}$/)
    expect(unblindedSignature).toBe(signatureAnswer.signature)
    expect(fetchSpy.mock.calls).toEqual([signRequest(twitterRequestBody)])
  })

  it('Throws quota error', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 403 }))

    await expect(
      getObfuscatedIdentifier(
        mockOffchainIdentifier,
        IdentifierPrefix.TWITTER,
        mockAccount,
        authSigner,
        serviceContext,
      ),
    ).rejects.toThrow(new Error(ErrorMessages.ODIS_QUOTA_ERROR))
    expect(fetchSpy.mock.calls).toEqual([signRequest(twitterRequestBody)])
  })

  it('Throws auth error', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 401 }))
    await expect(
      getObfuscatedIdentifier(
        mockOffchainIdentifier,
        IdentifierPrefix.TWITTER,
        mockAccount,
        authSigner,
        serviceContext,
      ),
    ).rejects.toThrow(new Error(ErrorMessages.ODIS_AUTH_ERROR))
    expect(fetchSpy.mock.calls).toEqual([signRequest(twitterRequestBody)])
  })

  it('keeps the fetch error as the cause of odisFetchError', async () => {
    const fetchError = new TypeError('fetch failed')
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw fetchError
    })

    const rejection = await getObfuscatedIdentifier(
      mockOffchainIdentifier,
      IdentifierPrefix.TWITTER,
      mockAccount,
      authSigner,
      serviceContext,
    ).catch((error) => error)

    expect(rejection).toBeInstanceOf(OdisError)
    expect(rejection.code).toBe(OdisErrorCode.FETCH)
    expect(rejection.message).toBe(`${ErrorMessages.ODIS_FETCH_ERROR}: ${fetchError}`)
    expect(rejection.cause).toBe(fetchError)
    expect(rejection).not.toHaveProperty('status')
    expect(fetchSpy.mock.calls).toEqual([
      signRequest(twitterRequestBody),
      signRequest(twitterRequestBody),
      signRequest(twitterRequestBody),
    ])
  })

  describe('for a phone number', () => {
    const mockE164Number = '+14155550000'
    const expectedPhoneHash = '0xf3ddadd1f488cdd42b9fa10354fdcae67c303ce182e71b30855733b50dce8301'

    it('blinds the number without its prefix and answers its pepper and hash', async () => {
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(signatureAnswer))

      // The mocked client blinds a message to itself, so this is what ODIS is asked to sign.
      const blsBlindingClient = new WasmBlsBlindingClient(serviceContext.odisPubKey)
      await expect(
        getBlindedIdentifier(mockE164Number, IdentifierPrefix.PHONE_NUMBER, blsBlindingClient),
      ).resolves.toBe(Buffer.from(mockE164Number).toString('base64'))

      await expect(
        getObfuscatedIdentifier(
          mockE164Number,
          IdentifierPrefix.PHONE_NUMBER,
          mockAccount,
          authSigner,
          serviceContext,
        ),
      ).resolves.toMatchObject({
        plaintextIdentifier: mockE164Number,
        pepper: expectedPepper,
        obfuscatedIdentifier: expectedPhoneHash,
      })
      expect(fetchSpy.mock.calls).toEqual([
        signRequest({
          account: mockAccount,
          blindedQueryPhoneNumber: Buffer.from(mockE164Number).toString('base64'),
          authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
        }),
      ])
    })

    it('refuses a number not in E.164 format before querying ODIS, without repeating it', async () => {
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(signatureAnswer))

      await expect(
        getObfuscatedIdentifier(
          '4155550000',
          IdentifierPrefix.PHONE_NUMBER,
          mockAccount,
          authSigner,
          serviceContext,
        ),
      ).rejects.toThrow(new Error('Invalid phone number, expected E.164 format'))
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    // The mocked client blinds a message to itself, so a number it accepts comes back as base64.
    it.each(['+12', '+123456789012345'])(
      'blinds %j, which has 2 or 15 digits, the bounds of E.164',
      async (phoneNumber) => {
        const blsBlindingClient = new WasmBlsBlindingClient(serviceContext.odisPubKey)
        await expect(
          getBlindedIdentifier(phoneNumber, IdentifierPrefix.PHONE_NUMBER, blsBlindingClient),
        ).resolves.toBe(Buffer.from(phoneNumber).toString('base64'))
      },
    )

    it.each([
      '+1',
      '+1234567890123456',
      '+01234567',
      '+14155550000\n',
      '+１４１５５５５００００',
      ' +14155550000',
      '+1 415 555 0000',
    ])('refuses to blind %j, which is not in E.164 format', async (phoneNumber) => {
      const blsBlindingClient = new WasmBlsBlindingClient(serviceContext.odisPubKey)
      await expect(
        getBlindedIdentifier(phoneNumber, IdentifierPrefix.PHONE_NUMBER, blsBlindingClient),
      ).rejects.toThrow(new Error('Invalid phone number, expected E.164 format'))
    })
  })
})

describe('the options of getObfuscatedIdentifier', () => {
  it('reach the request and the blinding client', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(signatureAnswer))
    const blindedByTheGivenClient = Buffer.from('blinded by the given client').toString('base64')
    const blsBlindingClient = {
      blindMessage: jest.fn(async () => blindedByTheGivenClient),
      unblindAndVerifyMessage: jest.fn(async (signature: string) => signature),
    }

    await expect(
      getObfuscatedIdentifier(
        mockOffchainIdentifier,
        IdentifierPrefix.TWITTER,
        mockAccount,
        authSigner,
        serviceContext,
        {
          clientVersion: '1.2.3',
          sessionID: 'session',
          keyVersion: 3,
          blindingFactor: 'blinding factor',
          blsBlindingClient,
        },
      ),
    ).resolves.toMatchObject({ unblindedSignature: signatureAnswer.signature })

    expect(blsBlindingClient.blindMessage.mock.calls).toEqual([
      [twitterRequestBody.blindedQueryPhoneNumber, Buffer.from('blinding factor')],
    ])
    expect(blsBlindingClient.unblindAndVerifyMessage.mock.calls).toEqual([
      [signatureAnswer.signature],
    ])
    expect(fetchSpy.mock.calls).toEqual([
      [
        endpoint,
        expect.objectContaining({
          body: JSON.stringify({
            account: mockAccount,
            blindedQueryPhoneNumber: blindedByTheGivenClient,
            version: '1.2.3',
            authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
            sessionID: 'session',
          }),
          headers: expect.objectContaining({ [KEY_VERSION_HEADER]: '3' }),
        }),
      ],
    ])
  })

  it('blind with the DEK of an EncryptionKeySigner when there is no blinding factor', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(signatureAnswer))
    const blsBlindingClient = {
      blindMessage: jest.fn(async (message: string) => message),
      unblindAndVerifyMessage: jest.fn(async (signature: string) => signature),
    }

    await getObfuscatedIdentifier(
      mockOffchainIdentifier,
      IdentifierPrefix.TWITTER,
      mockAccount,
      authSigner,
      serviceContext,
      { blsBlindingClient },
    )

    expect(blsBlindingClient.blindMessage.mock.calls).toEqual([
      [twitterRequestBody.blindedQueryPhoneNumber, Buffer.from(rawKey)],
    ])
  })
})

describe(getBlindedIdentifier, () => {
  // The client gets the caller's seed as it is, a plain Uint8Array without Buffer's methods. Since
  // `blindMessage` is a property, TypeScript checks its parameters strictly, so a client that types
  // its seed as Buffer does not compile.
  it('hands the seed to the blinding client as the caller gave it', async () => {
    const seed = Uint8Array.from([1, 2, 3])
    const blindMessage = jest.fn(async (message: string, _seed?: Uint8Array) => message)
    const blsBlindingClient: BlsBlindingClient = {
      blindMessage,
      unblindAndVerifyMessage: async (signature: string) => signature,
    }
    const bufferSeedClient = {
      blindMessage: async (message: string, _seed?: Buffer) => message,
      unblindAndVerifyMessage: async (signature: string) => signature,
    }
    // @ts-expect-error a seed typed Buffer
    const _refusedClient: BlsBlindingClient = bufferSeedClient

    await getBlindedIdentifier(
      mockOffchainIdentifier,
      IdentifierPrefix.TWITTER,
      blsBlindingClient,
      seed,
    )

    expect(blindMessage.mock.calls).toEqual([[twitterRequestBody.blindedQueryPhoneNumber, seed]])
    expect(blindMessage.mock.calls[0]?.[1]).toBe(seed)
  })
})

describe(getPepperFromThresholdSignature, () => {
  const base64Sig = 'vJeFZJ3MY5KlpI9+kIIozKkZSR4cMymLPh2GHZUatWIiiLILyOcTiw2uqK/LBReA'

  it('Hashes sigs correctly', () => {
    const signature = Buffer.from(base64Sig, 'base64')
    expect(getPepperFromThresholdSignature(signature)).toBe('piWqRHHYWtfg9')
  })

  it('hashes a signature given as a plain Uint8Array as it hashes the Buffer', () => {
    const signature = Uint8Array.from(Buffer.from(base64Sig, 'base64'))
    expect(getPepperFromThresholdSignature(signature)).toBe('piWqRHHYWtfg9')
  })
})
