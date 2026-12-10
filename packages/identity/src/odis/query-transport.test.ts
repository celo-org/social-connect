import { createServer, IncomingHttpHeaders, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { getBlindedIdentifierSignature } from './identifier'
import {
  AuthenticationMethod,
  CombinerEndpoint,
  KEY_VERSION_HEADER,
  PnpQuotaRequest,
  PnpQuotaResponseSchema,
  SignMessageRequest,
  signWithRawKey,
} from './protocol'
import { EncryptionKeySigner, OdisError, OdisErrorCode, queryOdis, ServiceContext } from './query'

// These tests run the real `fetch` against a local server, since a stubbed `Response` cannot fail
// halfway through its body.

interface ReceivedRequest {
  method?: string
  url?: string
  headers: IncomingHttpHeaders
  body: string
}

// The server records every request and answers the n-th request of a test with `answer(res, n)`.
let server: Server
let serviceContext: ServiceContext
let received: ReceivedRequest[]
let answer: (res: ServerResponse, index: number) => void

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (body += chunk))
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, body })
      answer(res, received.length - 1)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  serviceContext = { odisUrl: `http://127.0.0.1:${port}`, odisPubKey: '' }
})

afterAll(async () => {
  // fetch keeps its connections open for the next request, which would keep Jest waiting.
  server.closeAllConnections()
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  )
})

beforeEach(() => {
  received = []
})

function sendJson(res: ServerResponse, value: unknown) {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(value))
}

function sendStatus(res: ServerResponse, status: number) {
  res.writeHead(status, { 'Content-Type': 'text/plain' })
  res.end('not now')
}

// Sends the headers and the start of a body that promises more.
function sendHeadersAndPartOfTheBody(res: ServerResponse, sent?: () => void) {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' })
  res.write('{"success":', sent)
}

// Calls the real fetch and keeps each call's response, which resolves once its headers arrived.
function recordFetches(): Promise<Response>[] {
  const realFetch = globalThis.fetch
  const responses: Promise<Response>[] = []
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const response = realFetch(input, init)
    responses.push(response)
    return response
  })
  return responses
}

const mockAccount = '0x0000000000000000000000000000000000007E57'
const rawKey = '41e8e8593108eeedcbded883b8af34d2f028710355c57f4c10a056b72486aa04'
const authSigner: EncryptionKeySigner = {
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
  rawKey,
}

const quotaBody: PnpQuotaRequest = {
  account: mockAccount,
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
}
const quotaAnswer = { success: true, version: '1.0.0', performedQueryCount: 5, totalQuota: 10 }
const quotaRequest = expect.objectContaining({
  method: 'POST',
  url: CombinerEndpoint.PNP_QUOTA,
  body: JSON.stringify(quotaBody),
})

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

describe('queryOdis against a server', () => {
  it('recovers from a 500 with a second request', async () => {
    answer = (res, index) => (index === 0 ? sendStatus(res, 500) : sendJson(res, quotaAnswer))

    await expect(queryQuota()).resolves.toStrictEqual(quotaAnswer)
    expect(received).toEqual([quotaRequest, quotaRequest])
  })

  it.each([
    ['not JSON', 'not json'],
    ['empty', ''],
  ])(
    'throws RESPONSE with the parser error for a 200 body that is %s, after three requests',
    async (_, body) => {
      answer = (res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(body)
      }

      const error = await rejectionOf(queryQuota())

      expect(error.code).toBe(OdisErrorCode.RESPONSE)
      expect(error.message).toBe('odisResponseError')
      expect(error.status).toBe(200)
      expect(error.cause).toBeInstanceOf(SyntaxError)
      expect(received).toEqual([quotaRequest, quotaRequest, quotaRequest])
    },
  )

  it('throws FETCH when the connection closes after the headers, after three requests', async () => {
    answer = (res) => sendHeadersAndPartOfTheBody(res, () => res.destroy())
    const responses = recordFetches()

    const error = await rejectionOf(queryQuota())

    expect(error.code).toBe(OdisErrorCode.FETCH)
    expect(error.cause).toBeDefined()
    expect(error.message).toBe(`odisFetchError: ${String(error.cause)}`)
    expect(error).not.toHaveProperty('status')
    expect(received).toEqual([quotaRequest, quotaRequest, quotaRequest])
    // Every fetch got its headers, so each attempt failed reading the body.
    const statuses = (await Promise.all(responses)).map((response) => response.status)
    expect(statuses).toEqual([200, 200, 200])
  })

  it('throws ABORTED when the caller aborts after the headers, after one request', async () => {
    answer = (res) => sendHeadersAndPartOfTheBody(res)
    const responses = recordFetches()
    const controller = new AbortController()

    const call = queryQuota(controller)
    expect(responses).toHaveLength(1)
    expect((await responses[0])?.status).toBe(200)
    controller.abort()
    const error = await rejectionOf(call)

    expect(error.code).toBe(OdisErrorCode.ABORTED)
    expect(error.cause).toBeDefined()
    expect(error.message).toBe(`odisFetchError: ${String(error.cause)}`)
    expect(error).not.toHaveProperty('status')
    expect(received).toEqual([quotaRequest])
    // A retry on the aborted signal would fail before it reached the server, so count the fetches.
    expect(responses).toHaveLength(1)
  })

  it('sends the same body, Authorization and key version on each attempt of a sign request', async () => {
    const signatureAnswer = {
      success: true,
      version: '1.0.0',
      signature: '0Uj+qoAu7ASMVvm6hvcUGx2eO/cmNdyEgGn0mSoZH8/dujrC1++SZ1N6IP6v2I8A',
      performedQueryCount: 5,
      totalQuota: 10,
    }
    answer = (res, index) => (index === 0 ? sendStatus(res, 503) : sendJson(res, signatureAnswer))
    const blindedMessage = Buffer.from('twit://twitterHandle').toString('base64')
    const signBody: SignMessageRequest = {
      account: mockAccount,
      blindedQueryPhoneNumber: blindedMessage,
      authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY,
    }

    await expect(
      getBlindedIdentifierSignature(
        mockAccount,
        authSigner,
        serviceContext,
        blindedMessage,
        undefined,
        undefined,
        2,
      ),
    ).resolves.toBe(signatureAnswer.signature)

    const signRequest = expect.objectContaining({
      method: 'POST',
      url: CombinerEndpoint.PNP_SIGN,
      body: JSON.stringify(signBody),
      headers: expect.objectContaining({
        authorization: signWithRawKey(JSON.stringify(signBody), rawKey),
        [KEY_VERSION_HEADER]: '2',
      }),
    })
    expect(received).toEqual([signRequest, signRequest])
  })
})
