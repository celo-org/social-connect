import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { OdisContextName, signWithRawKey, WasmBlsBlindingClient } from '@celo/identity'
import { Hex, verifyMessage } from 'viem'
import { queryOdisForQuota, queryOdisForSalt } from './query'
import { ACCOUNT_ADDRESS, deks, PRIVATE_KEY } from './resources'

const CHAIN = { rpcURL: 'http://localhost', chainID: 11142220 }
const ACCOUNT = '0x6037800e91eaa703e38bad40c01410bbdf0fea7e'

interface SentRequest {
  body: string
  authorization: string | null
}

const originalFetch = globalThis.fetch
let sent: SentRequest[]

// Records each request and refuses it, so no test reaches ODIS.
beforeEach(() => {
  sent = []
  // A set PHONE_NUMBER would replace the random numbers of wallet-signed requests.
  delete process.env.PHONE_NUMBER
  globalThis.fetch = async (_url, init) => {
    sent.push({
      body: String(init?.body),
      authorization: new Headers(init?.headers).get('Authorization'),
    })
    return new Response('{}', { status: 401 })
  }
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

async function quotaRequest(privateKey?: string): Promise<SentRequest> {
  sent = []
  await assert.rejects(
    queryOdisForQuota(CHAIN, OdisContextName.CELO_SEPOLIA, undefined, privateKey),
    { message: 'odisAuthError' },
  )
  assert.equal(sent.length, 1)
  return sent[0]
}

test('a private key sends the same quota request with and without 0x', async () => {
  const request = await quotaRequest(PRIVATE_KEY)

  // TS signers keep quota per spelling of the address, so it stays in lower case.
  assert.equal(JSON.parse(request.body).account, ACCOUNT)
  assert.deepEqual(await quotaRequest('0x' + PRIVATE_KEY), request)
  assert.equal(
    request.authorization,
    '0x71534d37ff5598dde747e99369a9286ad6be899028c42e93d09420394afe68f36c6cc9020245433322792f7bfd1aaec142a8dfbf23a00e9a41ff813aec80071f1b',
  )
})

test('without a private key each quota request comes from a new account', async () => {
  const accounts = [await quotaRequest(), await quotaRequest()].map(
    ({ body }) => JSON.parse(body).account,
  )

  for (const account of accounts) {
    assert.match(account, /^0x[0-9a-f]{40}$/)
  }
  assert.notEqual(accounts[0], accounts[1])
})

// The load test starts a second's requests together, so they run at the same time.
const saltRequests = async (count: number, useDEK: boolean): Promise<SentRequest[]> => {
  const results = await Promise.allSettled(
    Array.from({ length: count }, () =>
      queryOdisForSalt(CHAIN, OdisContextName.CELO_SEPOLIA, undefined, useDEK),
    ),
  )
  for (const result of results) {
    assert.equal(result.status, 'rejected')
    assert.equal(result.reason.message, 'odisAuthError')
  }
  assert.equal(sent.length, count)
  return sent
}

test('wallet-signed salt requests each come from a new account that signed them', async () => {
  const requests = await saltRequests(2, false)
  const accounts = requests.map(({ body }) => JSON.parse(body).account)

  assert.notEqual(accounts[0], accounts[1])
  for (const [i, { body, authorization }] of requests.entries()) {
    assert.match(accounts[i], /^0x[0-9a-f]{40}$/)
    assert.ok(
      await verifyMessage({ address: accounts[i], message: body, signature: authorization as Hex }),
    )
  }
})

test('DEK-signed salt requests come from the built-in account, signed with its DEK', async () => {
  const [{ body, authorization }] = await saltRequests(1, true)

  assert.equal(ACCOUNT_ADDRESS, ACCOUNT)
  assert.equal(JSON.parse(body).account, ACCOUNT)
  assert.equal(authorization, signWithRawKey(body, deks[0].privateKey))
})

for (const useDEK of [false, true]) {
  test(`salt requests sent together ask for different numbers, useDEK ${useDEK}`, async (t) => {
    // Only the blinding client sees the number; the request holds it blinded. The spy calls through.
    const blindMessage = t.mock.method(WasmBlsBlindingClient.prototype, 'blindMessage')

    await saltRequests(10, useDEK)

    const numbers = blindMessage.mock.calls.map((call) => call.arguments[0])
    assert.equal(numbers.length, 10)
    assert.equal(new Set(numbers).size, 10)
  })
}
