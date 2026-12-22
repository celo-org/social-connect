import { getEventListeners } from 'node:events'
import {
  getBlindedIdentifierSignature,
  getObfuscatedIdentifier,
  IdentifierPrefix,
} from './identifier'
import {
  AuthenticationMethod,
  CombinerEndpoint,
  PnpQuotaRequest,
  isPnpQuotaResponse,
  SignMessageRequest,
} from './protocol'
import {
  AuthSigner,
  EncryptionKeySigner,
  OdisError,
  OdisErrorCode,
  OdisQueryOptions,
  queryOdis,
  ServiceContext,
  WalletKeySigner,
} from './query'
import { getPnpQuotaStatus } from './quota'

const mockAccount = '0x0000000000000000000000000000000000007e57'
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

function queryQuota(options?: OdisQueryOptions) {
  return queryOdis(
    quotaBody,
    serviceContext,
    CombinerEndpoint.PNP_QUOTA,
    isPnpQuotaResponse,
    { Authorization: 'authorization' },
    options,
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
  // says whether the caller aborted. This is also the test that pins that ABORTED is not
  // retried: a retry would end at the abort check with the signal's reason, not this TypeError.
  it("throws ABORTED for any fetch error once the caller's signal fired, without retrying", async () => {
    const controller = new AbortController()
    const fetchError = new TypeError('Network request failed')
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      controller.abort()
      throw fetchError
    })

    const error = await rejectionOf(queryQuota({ signal: controller.signal }))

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

    const error = await rejectionOf(queryQuota({ signal: new AbortController().signal }))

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

const signatureAnswer = {
  success: true,
  version: '1.0.0',
  signature: '0Uj+qoAu7ASMVvm6hvcUGx2eO/cmNdyEgGn0mSoZH8/dujrC1++SZ1N6IP6v2I8A',
  performedQueryCount: 5,
  totalQuota: 10,
}

// A wallet-key signer that records whether it was asked to sign.
function recordingSigner(): WalletKeySigner & { sign191: jest.Mock } {
  return { authenticationMethod: AuthenticationMethod.WALLET_KEY, sign191: jest.fn() }
}

// What `call` rejected with, checked to be a TypeError. Fails the test when it resolved.
async function typeErrorMessageOf(call: Promise<unknown>): Promise<string> {
  const error = await call.then(
    (value) => new Error(`expected a rejection, got ${JSON.stringify(value)}`),
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(TypeError)
  return (error as TypeError).message
}

// Lets a test make the calls that TypeScript refuses, as plain JavaScript can.
type UncheckedCall = (...args: unknown[]) => Promise<unknown>

// Each of the four functions with its declared parameter count, its answer, and a call that
// passes its required arguments followed by `rest`.
const functions: [
  name: string,
  declared: number,
  answer: object,
  call: (signer: AuthSigner, ...rest: unknown[]) => Promise<unknown>,
][] = [
  [
    'getObfuscatedIdentifier',
    6,
    signatureAnswer,
    (signer, ...rest) =>
      (getObfuscatedIdentifier as UncheckedCall)(
        'twitterHandle',
        IdentifierPrefix.TWITTER,
        mockAccount,
        signer,
        serviceContext,
        ...rest,
      ),
  ],
  [
    'getBlindedIdentifierSignature',
    5,
    signatureAnswer,
    (signer, ...rest) =>
      (getBlindedIdentifierSignature as UncheckedCall)(
        mockAccount,
        signer,
        serviceContext,
        blindedMessage,
        ...rest,
      ),
  ],
  [
    'getPnpQuotaStatus',
    4,
    quotaAnswer,
    (signer, ...rest) =>
      (getPnpQuotaStatus as UncheckedCall)(mockAccount, signer, serviceContext, ...rest),
  ],
  [
    'queryOdis',
    6,
    quotaAnswer,
    (_signer, ...rest) =>
      (queryOdis as UncheckedCall)(
        quotaBody,
        serviceContext,
        CombinerEndpoint.PNP_QUOTA,
        isPnpQuotaResponse,
        { Authorization: 'authorization' },
        ...rest,
      ),
  ],
]

describe.each(functions)('%s', (name, declared, answer, call) => {
  // A 5.x caller passes a blinding factor, a client version or an AbortController where the
  // options go.
  it.each([
    ['a string', 'blinding factor'],
    ['null', null],
    ['an array', []],
    ['a class instance', new AbortController()],
  ])('refuses %s as options before it signs or fetches', async (_, options) => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))
    const signer = recordingSigner()

    await expect(typeErrorMessageOf(call(signer, options))).resolves.toBe(
      `${name}: options must be a plain object`,
    )
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('refuses one argument too many before it signs or fetches', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))
    const signer = recordingSigner()

    await expect(typeErrorMessageOf(call(signer, {}, 'session'))).resolves.toBe(
      `${name} takes at most ${declared} arguments; pass optional settings in the options object`,
    )
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it.each([0, -1, 1.5, NaN, Infinity, '10', 2_147_483_648])(
    'refuses a timeoutMs of %p before it signs or fetches',
    async (timeoutMs) => {
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(answer))
      const signer = recordingSigner()

      await expect(typeErrorMessageOf(call(signer, { timeoutMs }))).resolves.toBe(
        'timeoutMs must be an integer from 1 to 2147483647',
      )
      expect(signer.sign191).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  // A JavaScript caller moving from 5.x may pass the controller where its signal goes.
  it.each([
    ['an AbortController', new AbortController()],
    ['null', null],
    ['an object without addEventListener', { aborted: false }],
  ])('refuses %s as the signal before it signs or fetches', async (_, signal) => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))
    const signer = recordingSigner()

    await expect(typeErrorMessageOf(call(signer, { signal }))).resolves.toBe(
      `${name}: options.signal must be an AbortSignal`,
    )
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // A caller moving from 5.x may write `{ abortController }` where its signal goes. The call would
  // ignore the key, and the caller's abort would never fire.
  it.each([
    ['an AbortController', new AbortController()],
    ['undefined', undefined],
  ])('refuses an abortController key holding %s before it signs or fetches', async (_, value) => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))
    const signer = recordingSigner()

    await expect(typeErrorMessageOf(call(signer, { abortController: value }))).resolves.toBe(
      `${name}: use options.signal instead of options.abortController`,
    )
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('refuses an abortController key beside a signal before it signs or fetches', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))
    const signer = recordingSigner()
    const options = {
      abortController: new AbortController(),
      signal: new AbortController().signal,
    }

    await expect(typeErrorMessageOf(call(signer, options))).resolves.toBe(
      `${name}: use options.signal instead of options.abortController`,
    )
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // A signal from a polyfill need not be an instance of the global AbortSignal.
  it('takes a signal that is not an AbortSignal but has its methods', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 403 }))
    const signal = { aborted: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }

    const error = await rejectionOf(call(authSigner, { signal }))

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.QUOTA,
      message: 'odisQuotaError',
      status: 403,
    })
    expect(signal.addEventListener).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('takes options without a prototype', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 403 }))

    const error = await rejectionOf(call(authSigner, Object.create(null)))

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.QUOTA,
      message: 'odisQuotaError',
      status: 403,
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('ends with ABORTED before it signs or fetches when the signal fired before the call', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answer))
    const signer = recordingSigner()
    const controller = new AbortController()
    controller.abort()

    const error = await rejectionOf(call(signer, { signal: controller.signal }))

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.ABORTED,
      message: `odisFetchError: ${String(controller.signal.reason)}`,
    })
    expect(error.cause).toBe(controller.signal.reason)
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('ends with TIMEOUT after three requests that get no answer within timeoutMs', async () => {
    // Settles as a fetch does: only when its signal fires.
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        (_, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
          ),
      )

    const error = await rejectionOf(call(authSigner, { timeoutMs: 50 }))

    expect(error.code).toBe(OdisErrorCode.TIMEOUT)
    expect(error.message).toBe('odisFetchError: Error: attempt timed out after 50 ms')
    expect(error).not.toHaveProperty('status')
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })
})

it('getObfuscatedIdentifier ends with ABORTED before it blinds when the signal fired before the call', async () => {
  const fetchSpy = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json(signatureAnswer))
  const blsBlindingClient = { blindMessage: jest.fn(), unblindAndVerifyMessage: jest.fn() }
  const signer = recordingSigner()
  const controller = new AbortController()
  controller.abort()

  const error = await rejectionOf(
    getObfuscatedIdentifier(
      'twitterHandle',
      IdentifierPrefix.TWITTER,
      mockAccount,
      signer,
      serviceContext,
      { blsBlindingClient, signal: controller.signal },
    ),
  )

  expect(fieldsOf(error)).toStrictEqual({
    code: OdisErrorCode.ABORTED,
    message: `odisFetchError: ${String(controller.signal.reason)}`,
  })
  expect(error.cause).toBe(controller.signal.reason)
  expect(blsBlindingClient.blindMessage).not.toHaveBeenCalled()
  expect(signer.sign191).not.toHaveBeenCalled()
  expect(fetchSpy).not.toHaveBeenCalled()
})

describe('5.x positional calls', () => {
  // TypeScript refuses these calls, and plain JavaScript gets the TypeError.
  it('fail to compile and throw before they sign or fetch', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(signatureAnswer))
    const signer = recordingSigner()

    await expect(
      typeErrorMessageOf(
        getObfuscatedIdentifier(
          'twitterHandle',
          IdentifierPrefix.TWITTER,
          mockAccount,
          signer,
          serviceContext,
          // @ts-expect-error a blinding factor where the options go
          'blinding factor',
        ),
      ),
    ).resolves.toBe('getObfuscatedIdentifier: options must be a plain object')
    await expect(
      typeErrorMessageOf(
        getBlindedIdentifierSignature(
          mockAccount,
          signer,
          serviceContext,
          blindedMessage,
          undefined,
          // @ts-expect-error a session ID after the options
          'session',
        ),
      ),
    ).resolves.toBe(
      'getBlindedIdentifierSignature takes at most 5 arguments; pass optional settings in the options object',
    )
    await expect(
      // @ts-expect-error a client version where the options go
      typeErrorMessageOf(getPnpQuotaStatus(mockAccount, signer, serviceContext, '1.0.0')),
    ).resolves.toBe('getPnpQuotaStatus: options must be a plain object')
    await expect(
      typeErrorMessageOf(
        queryOdis(
          quotaBody,
          serviceContext,
          CombinerEndpoint.PNP_QUOTA,
          isPnpQuotaResponse,
          { Authorization: 'authorization' },
          undefined,
          // @ts-expect-error an argument after the options
          new AbortController(),
        ),
      ),
    ).resolves.toBe(
      'queryOdis takes at most 6 arguments; pass optional settings in the options object',
    )
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // A 5.x caller passes a schema object as the fourth argument, or `undefined` where it still
  // imports one of the removed schemas.
  it.each([
    ['undefined', undefined],
    ['a schema object', { decode: () => ({}) }],
  ])(
    'throw before they fetch when the fourth argument of queryOdis is %s, not a function',
    async (_, isResponse) => {
      const fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(quotaAnswer))

      await expect(
        typeErrorMessageOf(
          queryOdis(
            quotaBody,
            serviceContext,
            CombinerEndpoint.PNP_QUOTA,
            // @ts-expect-error a fourth argument that is not a function
            isResponse,
            { Authorization: 'authorization' },
          ),
        ),
      ).resolves.toBe('queryOdis: isResponse must be a function')
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )
})

// TypeScript refuses these arguments; plain JavaScript gets what the call makes of them.
describe('arguments wider than the parameter types', () => {
  it('make queryOdis post the body to /status, which the Rust combiner answers with 405', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 405 }))

    const error = await rejectionOf(
      queryOdis(
        quotaBody,
        serviceContext,
        // @ts-expect-error a GET route, which takes no signed body
        CombinerEndpoint.STATUS,
        isPnpQuotaResponse,
        { Authorization: 'authorization' },
      ),
    )

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.CLIENT,
      message: 'Unknown Client Error 405',
      status: 405,
    })
    expect(fetchSpy.mock.calls).toEqual([requestTo(CombinerEndpoint.STATUS, quotaBody)])
  })

  it('make getPnpQuotaStatus refuse an account that is not an address before it signs or fetches', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(quotaAnswer))
    const signer = recordingSigner()

    await expect(
      // @ts-expect-error an account typed string
      getPnpQuotaStatus('not an address', signer, serviceContext),
    ).rejects.toStrictEqual(new Error('body.account is not a valid Address'))
    expect(signer.sign191).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

// Listeners left on a long-lived signal, such as an app's shutdown signal, pile up until Node
// prints a MaxListenersExceededWarning. A test cannot see that warning: Jest gives each test
// file a copy of `process`, which the warnings of the real one never reach. So the test counts
// the listeners on the signal.
describe('a signal that many calls share', () => {
  // Settles as a fetch does that gets no answer: only when its signal fires.
  const noAnswer = (init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
    )
  // Each kind of call: the answers its attempts get, its options and how it ends.
  const kinds: [
    name: string,
    answers: ((init?: RequestInit) => Promise<Response>)[],
    options: OdisQueryOptions,
    outcome: string,
  ][] = [
    ['an answer', [async () => Response.json(quotaAnswer)], {}, 'answer'],
    ['a 403', [async () => new Response(null, { status: 403 })], {}, OdisErrorCode.QUOTA],
    [
      'a 500, then an answer after the wait',
      [async () => new Response(null, { status: 500 }), async () => Response.json(quotaAnswer)],
      {},
      'answer',
    ],
    ['no answer in time', [noAnswer, noAnswer, noAnswer], { timeoutMs: 20 }, OdisErrorCode.TIMEOUT],
  ]

  it('keeps no listener on it after calls that succeed, fail, wait to retry or time out', async () => {
    let answers: ((init?: RequestInit) => Promise<Response>)[] = []
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        (_, init) => answers.shift()?.(init) ?? Promise.reject(new Error('one request too many')),
      )
    const { signal } = new AbortController()
    const addListener = jest.spyOn(signal, 'addEventListener')
    const removeListener = jest.spyOn(signal, 'removeEventListener')

    for (let round = 0; round < 3; round++) {
      for (const [name, kindAnswers, options, outcome] of kinds) {
        answers = [...kindAnswers]

        await expect(
          queryQuota({ ...options, signal }).then(
            () => 'answer',
            (error: OdisError) => error.code,
          ),
        ).resolves.toBe(outcome)

        expect({ name, answersLeft: answers.length }).toEqual({ name, answersLeft: 0 })
        expect(getEventListeners(signal, 'abort')).toEqual([])
        expect(removeListener.mock.calls).toEqual(addListener.mock.calls)
      }
    }
    // Every attempt listened on the signal: 7 attempts in each of 3 rounds.
    expect(fetchSpy).toHaveBeenCalledTimes(21)
    expect(addListener.mock.calls.length).toBeGreaterThanOrEqual(21)
  })
})

// React Native rejects an aborted fetch with a plain TypeError, so the code comes from which side
// aborted, not from the error.
describe('a fetch that rejects with a plain TypeError once its signal fires', () => {
  function stubFetch(onFetch?: () => void) {
    return jest.spyOn(globalThis, 'fetch').mockImplementation((_, init) => {
      const response = new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () =>
          reject(new TypeError('Network request failed')),
        ),
      )
      onFetch?.()
      return response
    })
  }

  it('ends with TIMEOUT after the time limit, after three requests', async () => {
    const fetchSpy = stubFetch()

    const error = await rejectionOf(queryQuota({ timeoutMs: 50 }))

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.TIMEOUT,
      message: 'odisFetchError: TypeError: Network request failed',
    })
    expect(fetchSpy.mock.calls).toEqual([quotaRequest, quotaRequest, quotaRequest])
  })

  it("ends with ABORTED after the caller's abort, after one request", async () => {
    const controller = new AbortController()
    const fetchSpy = stubFetch(() => setTimeout(() => controller.abort(), 10))

    const error = await rejectionOf(queryQuota({ signal: controller.signal }))

    expect(fieldsOf(error)).toStrictEqual({
      code: OdisErrorCode.ABORTED,
      message: 'odisFetchError: TypeError: Network request failed',
    })
    expect(fetchSpy.mock.calls).toEqual([quotaRequest])
  })
})

describe('the time limit of an attempt', () => {
  const timeoutMs = 2_147_483_647

  it.each<
    [string, (init: RequestInit | undefined, caller: AbortController) => Promise<Response>, string]
  >([
    ['succeeds', async () => Response.json(quotaAnswer), 'answer'],
    ['gets a 403', async () => new Response(null, { status: 403 }), OdisErrorCode.QUOTA],
    [
      'is aborted by the caller',
      (init, caller) => {
        const response = new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
        )
        caller.abort()
        return response
      },
      OdisErrorCode.ABORTED,
    ],
  ])('is cleared when the call %s', async (_, answer, outcome) => {
    const caller = new AbortController()
    jest.spyOn(globalThis, 'fetch').mockImplementation((_, init) => answer(init, caller))
    const setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout')
    const clearTimeoutSpy = jest.spyOn(globalThis, 'clearTimeout')

    await expect(
      queryQuota({ timeoutMs, signal: caller.signal }).then(
        () => 'answer',
        (error: OdisError) => error.code,
      ),
    ).resolves.toBe(outcome)

    const timers = setTimeoutSpy.mock.calls.flatMap(([, delay], index) =>
      delay === timeoutMs ? [setTimeoutSpy.mock.results[index]?.value] : [],
    )
    expect(timers).toHaveLength(1)
    for (const timer of timers) {
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timer)
    }
  })

  it("is cleared, if it was set, when the signal's addEventListener throws", async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(quotaAnswer))
    const setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout')
    const clearTimeoutSpy = jest.spyOn(globalThis, 'clearTimeout')
    const refusal = new Error('listener refused')
    const signal = {
      aborted: false,
      addEventListener: () => {
        throw refusal
      },
      removeEventListener: jest.fn(),
    }

    await expect(queryQuota({ timeoutMs, signal: signal as unknown as AbortSignal })).rejects.toBe(
      refusal,
    )

    const timers = setTimeoutSpy.mock.calls.flatMap(([, delay], index) =>
      delay === timeoutMs ? [setTimeoutSpy.mock.results[index]?.value] : [],
    )
    for (const timer of timers) {
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timer)
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
