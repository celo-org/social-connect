import { AuthenticationMethod, CombinerEndpoint } from './protocol'
import {
  EncryptionKeySigner,
  ErrorMessages,
  OdisError,
  OdisErrorCode,
  ServiceContext,
} from './query'
import { getPnpQuotaStatus, PnpClientQuotaStatus } from './quota'

const mockAccount = '0x0000000000000000000000000000000000007E57'
const serviceContext: ServiceContext = {
  odisUrl: 'https://mockodis.com',
  odisPubKey:
    '7FsWGsFnmVvRfMDpzz95Np76wf/1sPaK0Og9yiB+P8QbjiC8FV67NBans9hzZEkBaQMhiapzgMR6CkZIZPvgwQboAxl65JWRZecGe5V3XO4sdKeNemdAZ2TzQuWkuZoA',
}
const endpoint = serviceContext.odisUrl + CombinerEndpoint.PNP_QUOTA
const rawKey = '41e8e8593108eeedcbded883b8af34d2f028710355c57f4c10a056b72486aa04'

const authSigner: EncryptionKeySigner = {
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
  rawKey,
}

// The arguments of the `fetch` call that posts the quota request for `mockAccount`.
const quotaRequest = [
  endpoint,
  expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({
      account: mockAccount,
      authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
    }),
  }),
]

describe(getPnpQuotaStatus, () => {
  it('returns the correct remaining quota amount', async () => {
    const performedQueryCount = 5
    const totalQuota = 10
    const version = ''
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({ success: true, totalQuota, performedQueryCount, version }),
      )

    await expect(
      getPnpQuotaStatus(mockAccount, authSigner, serviceContext),
    ).resolves.toStrictEqual<PnpClientQuotaStatus>({
      performedQueryCount,
      totalQuota,
      remainingQuota: totalQuota - performedQueryCount,
      version,
      warnings: undefined,
    })
    expect(fetchSpy.mock.calls).toEqual([quotaRequest])
  })

  it('sends clientVersion as the version and the sessionID', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({ success: true, totalQuota: 10, performedQueryCount: 5, version: '' }),
      )

    await getPnpQuotaStatus(mockAccount, authSigner, serviceContext, {
      clientVersion: '1.2.3',
      sessionID: 'session',
    })

    expect(fetchSpy.mock.calls).toEqual([
      [
        endpoint,
        expect.objectContaining({
          body: JSON.stringify({
            account: mockAccount,
            version: '1.2.3',
            authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
            sessionID: 'session',
          }),
        }),
      ],
    ])
  })

  it('throws REFUSED with the error of a failure response', async () => {
    const error = 'CELO_ODIS_WARN_03 QUOTA Requester exceeded service query quota'
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ success: false, version: '', error }))

    const rejection = await getPnpQuotaStatus(mockAccount, authSigner, serviceContext).catch(
      (reason: unknown) => reason,
    )

    expect(rejection).toBeInstanceOf(OdisError)
    expect(rejection).toMatchObject({ code: OdisErrorCode.REFUSED, message: error })
    expect(rejection).not.toHaveProperty('status')
    expect(fetchSpy.mock.calls).toEqual([quotaRequest])
  })

  it('throws RESPONSE for a failure response without an error, after three requests', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ success: false, version: '' }))

    const rejection = await getPnpQuotaStatus(mockAccount, authSigner, serviceContext).catch(
      (reason: unknown) => reason,
    )

    expect(rejection).toBeInstanceOf(OdisError)
    expect(rejection).toMatchObject({
      code: OdisErrorCode.RESPONSE,
      message: ErrorMessages.ODIS_RESPONSE_ERROR,
      status: 200,
    })
    expect(fetchSpy.mock.calls).toEqual([quotaRequest, quotaRequest, quotaRequest])
  })
})
