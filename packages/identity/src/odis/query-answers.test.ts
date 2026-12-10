import { getBlindedIdentifierSignature } from './identifier'
import {
  AuthenticationMethod,
  CombinerEndpoint,
  PnpQuotaRequest,
  PnpQuotaResponseSchema,
  SignMessageRequest,
} from './protocol'
import { EncryptionKeySigner, OdisError, OdisErrorCode, queryOdis, ServiceContext } from './query'
import { getPnpQuotaStatus } from './quota'

const mockAccount = '0x0000000000000000000000000000000000007E57'
const serviceContext: ServiceContext = {
  odisUrl: 'https://mockodis.com',
  odisPubKey:
    '7FsWGsFnmVvRfMDpzz95Np76wf/1sPaK0Og9yiB+P8QbjiC8FV67NBans9hzZEkBaQMhiapzgMR6CkZIZPvgwQboAxl65JWRZecGe5V3XO4sdKeNemdAZ2TzQuWkuZoA',
}
const authSigner: EncryptionKeySigner = {
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
  rawKey: '41e8e8593108eeedcbded883b8af34d2f028710355c57f4c10a056b72486aa04',
}

const quotaBody: PnpQuotaRequest = {
  account: mockAccount,
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
}
const blindedMessage = Buffer.from('twit://twitterHandle').toString('base64')
const signBody: SignMessageRequest = {
  account: mockAccount,
  blindedQueryPhoneNumber: blindedMessage,
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
}

// The arguments of a `fetch` call that posts `body` to `endpoint`.
const requestTo = (endpoint: CombinerEndpoint, body: object) => [
  serviceContext.odisUrl + endpoint,
  expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }),
]
const quotaRequest = requestTo(CombinerEndpoint.PNP_QUOTA, quotaBody)

const quotaAnswer = { success: true, version: '1.0.0', performedQueryCount: 5, totalQuota: 10 }

function queryQuota(controller?: AbortController) {
  return queryOdis(
    quotaBody,
    serviceContext,
    CombinerEndpoint.PNP_QUOTA,
    PnpQuotaResponseSchema,
    { Authorization: 'authorization' },
    controller,
  )
}

// What `call` rejected with. Fails the test when it resolved.
async function rejectionOf(call: Promise<unknown>): Promise<OdisError> {
  const error = await call.then(
    (value) => new Error(`expected a rejection, got ${JSON.stringify(value)}`),
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(OdisError)
  return error as OdisError
}

// The fields callers read from an OdisError, with `status` only when the error has one.
function fieldsOf(error: OdisError) {
  const { code, message } = error
  return 'status' in error ? { code, message, status: error.status } : { code, message }
}

describe('queryOdis', () => {
  it.each([
    [400, OdisErrorCode.BAD_INPUT, 'odisBadInputError', 1],
    [401, OdisErrorCode.AUTH, 'odisAuthError', 1],
    [403, OdisErrorCode.QUOTA, 'odisQuotaError', 1],
    [429, OdisErrorCode.RATE_LIMIT, 'odisRateLimitError', 1],
    [418, OdisErrorCode.CLIENT, 'Unknown Client Error 418', 1],
    [500, OdisErrorCode.SERVER, 'Unknown failure 500', 3],
    [503, OdisErrorCode.SERVER, 'Unknown failure 503', 3],
    [302, OdisErrorCode.SERVER, 'Unknown failure 302', 3],
  ])(
    'throws for a %i answer the code %s and message %j after %i request(s)',
    async (status, code, message, requests) => {
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => new Response('error page', { status }))

      const error = await rejectionOf(queryQuota())

      expect(fieldsOf(error)).toStrictEqual({ code, message, status })
      expect(error.name).toBe('OdisError')
      expect(error.cause).toBeUndefined()
      expect(fetchSpy.mock.calls).toEqual(Array(requests).fill(quotaRequest))
    },
  )

  it.each([
    [[500, 502, 503], OdisErrorCode.SERVER, 'Unknown failure 503', 503],
    [[500, 403], OdisErrorCode.QUOTA, 'odisQuotaError', 403],
  ])(
    'throws the error of the last request for the answers %j',
    async (statuses, code, message, status) => {
      let index = 0
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => new Response('error page', { status: statuses[index++] }))

      const error = await rejectionOf(queryQuota())

      expect(fieldsOf(error)).toStrictEqual({ code, message, status })
      expect(fetchSpy.mock.calls).toEqual(Array(statuses.length).fill(quotaRequest))
    },
  )

  it('cancels the body of a status answer', async () => {
    const cancel = jest.fn()
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(new ReadableStream({ cancel }), { status: 403 }))

    const error = await rejectionOf(queryQuota())

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.QUOTA,
      message: 'odisQuotaError',
      status: 403,
    })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('throws the status error when the body fails to cancel', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            cancel() {
              throw new Error('cancel failed')
            },
          }),
          { status: 403 },
        ),
    )

    const error = await rejectionOf(queryQuota())

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.QUOTA,
      message: 'odisQuotaError',
      status: 403,
    })
    expect(error.cause).toBeUndefined()
  })

  it('throws RESPONSE with the status for a 2xx answer that fails the answer check, after three requests', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ success: true, version: '1.0.0' }))

    const error = await rejectionOf(queryQuota())

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.RESPONSE,
      message: 'odisResponseError',
      status: 200,
    })
    expect(error.cause).toBeUndefined()
    expect(fetchSpy.mock.calls).toEqual([quotaRequest, quotaRequest, quotaRequest])
  })

  it('returns the answer with the fields the check does not know', async () => {
    const answer = { ...quotaAnswer, region: 'eu' }
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))

    await expect(queryQuota()).resolves.toStrictEqual(answer)
    expect(fetchSpy.mock.calls).toEqual([quotaRequest])
  })

  it('returns an answer with success: false', async () => {
    const answer = {
      success: false,
      version: '1.0.0',
      error: 'CELO_ODIS_WARN_03 QUOTA Requester exceeded service query quota',
    }
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))

    await expect(queryQuota()).resolves.toStrictEqual(answer)
    expect(fetchSpy.mock.calls).toEqual([quotaRequest])
  })

  // React Native rejects an aborted fetch with a plain TypeError, so only the caller's signal
  // says whether the caller aborted.
  it("throws ABORTED for any fetch error once the caller's signal fired, without retrying", async () => {
    const controller = new AbortController()
    const fetchError = new TypeError('Network request failed')
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      controller.abort()
      throw fetchError
    })

    const error = await rejectionOf(queryQuota(controller))

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.ABORTED,
      message: 'odisFetchError: TypeError: Network request failed',
    })
    expect(error.cause).toBe(fetchError)
    expect(fetchSpy.mock.calls).toEqual([quotaRequest])
  })

  it('throws FETCH for an AbortError the caller did not cause, after three requests', async () => {
    const fetchError = new DOMException('This operation was aborted', 'AbortError')
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw fetchError
    })

    const error = await rejectionOf(queryQuota(new AbortController()))

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.FETCH,
      message: 'odisFetchError: AbortError: This operation was aborted',
    })
    expect(error.cause).toBe(fetchError)
    expect(fetchSpy.mock.calls).toEqual([quotaRequest, quotaRequest, quotaRequest])
  })
})

describe('an answer with success: false', () => {
  const answer = {
    success: false,
    version: '1.0.0',
    error: 'CELO_ODIS_ERR_00 Something went wrong',
  }

  it('makes getBlindedIdentifierSignature throw REFUSED with its error, after one request', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))

    const error = await rejectionOf(
      getBlindedIdentifierSignature(mockAccount, authSigner, serviceContext, blindedMessage),
    )

    expect(fieldsOf(error)).toStrictEqual({ code: OdisErrorCode.REFUSED, message: answer.error })
    expect(error.cause).toBeUndefined()
    expect(fetchSpy.mock.calls).toEqual([requestTo(CombinerEndpoint.PNP_SIGN, signBody)])
  })

  it('makes getPnpQuotaStatus throw REFUSED with its error, after one request', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))

    const error = await rejectionOf(getPnpQuotaStatus(mockAccount, authSigner, serviceContext))

    expect(fieldsOf(error)).toStrictEqual({ code: OdisErrorCode.REFUSED, message: answer.error })
    expect(error.cause).toBeUndefined()
    expect(fetchSpy.mock.calls).toEqual([quotaRequest])
  })
})
