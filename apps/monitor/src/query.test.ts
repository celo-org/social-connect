import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { OdisContextName } from '@celo/identity'
import { queryOdisForQuota, queryOdisForSalt } from './query'
import { ACCOUNT_ADDRESS, PRIVATE_KEY } from './resources'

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

test('a DEK-signed request comes from the built-in account', async () => {
  await assert.rejects(queryOdisForSalt(CHAIN, OdisContextName.CELO_SEPOLIA, undefined, true), {
    message: 'odisAuthError',
  })

  assert.equal(ACCOUNT_ADDRESS, ACCOUNT)
  assert.equal(sent.length, 1)
  assert.equal(JSON.parse(sent[0].body).account, ACCOUNT)
})
