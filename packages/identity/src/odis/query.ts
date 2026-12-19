import debugFactory from 'debug'
import { Address, Hex, isAddress, SignableMessage } from 'viem'
import { ErrorMessages, OdisError, OdisErrorCode, throwIfAborted } from './errors'
import { checkOptions, DEFAULT_TIMEOUT_MS, OdisQueryOptions } from './options'
import {
  AuthenticationMethod,
  OdisQueryEndpoint,
  OdisRequest,
  OdisRequestHeader,
  OdisResponse,
  signWithRawKey,
} from './protocol'

const debug = debugFactory('kit:odis:query')

export interface WalletKeySigner {
  authenticationMethod: AuthenticationMethod.WALLET_KEY
  sign191: ({ message, account }: { message: SignableMessage; account: Address }) => Promise<Hex>
}

/*
 * @property rawKey is NOT 0x prefixed
 */
export interface EncryptionKeySigner {
  authenticationMethod: AuthenticationMethod.ENCRYPTION_KEY
  rawKey: string
}

// Support signing with the DEK or with the
export type AuthSigner = WalletKeySigner | EncryptionKeySigner

// Callers import these from this module, `@celo/identity/lib/odis/query`, which is also
// `OdisUtils.Query`.
export { AuthenticationMethod, signWithRawKey }
export type { OdisRequest }
export { ErrorMessages, OdisError, OdisErrorCode }
export type { OdisQueryOptions }

export interface ServiceContext {
  odisUrl: string // combiner url
  odisPubKey: string
}

export const ODIS_CELO_SEPOLIA_CONTEXT: ServiceContext = {
  odisUrl: 'https://odis-combiner.celo-sepolia.celo-testnet.org',
  odisPubKey:
    'kPoRxWdEdZ/Nd3uQnp3FJFs54zuiS+ksqvOm9x8vY6KHPG8jrfqysvIRU0wtqYsBKA7SoAsICMBv8C/Fb2ZpDOqhSqvr/sZbZoHmQfvbqrzbtDIPvUIrHgRS0ydJCMsA',
}

export const ODIS_MAINNET_CONTEXT: ServiceContext = {
  odisUrl: 'https://odis-combiner-mainnet.rc1-europe-west1.celo-testnet.org',
  odisPubKey:
    'FvreHfLmhBjwxHxsxeyrcOLtSonC9j7K3WrS4QapYsQH6LdaDTaNGmnlQMfFY04Bp/K4wAvqQwO9/bqPVCKf8Ze8OZo8Frmog4JY4xAiwrsqOXxug11+htjEe1pj4uMA',
}

export enum OdisContextName {
  MAINNET = 'mainnet',
  CELO_SEPOLIA = 'celo-sepolia',
}

// Throws on a name it does not know rather than falling back to mainnet: a JavaScript caller that
// still passes a removed name, such as OdisContextName.ALFAJORES, passes undefined.
export function getServiceContext(contextName: OdisContextName): ServiceContext {
  switch (contextName) {
    case OdisContextName.CELO_SEPOLIA:
      return ODIS_CELO_SEPOLIA_CONTEXT
    case OdisContextName.MAINNET:
      return ODIS_MAINNET_CONTEXT
    default:
      throw new Error(
        `Unknown ODIS context name ${String(contextName)}, expected one of: ${Object.values(OdisContextName).join(', ')}`,
      )
  }
}

export async function getOdisPnpRequestAuth(
  body: OdisRequest,
  signer: AuthSigner,
): Promise<string> {
  // Sign payload using provided account and authentication method.
  const bodyString = JSON.stringify(body)
  if (signer.authenticationMethod === AuthenticationMethod.ENCRYPTION_KEY) {
    return signWithRawKey(bodyString, signer.rawKey)
  }
  if (signer.authenticationMethod === AuthenticationMethod.WALLET_KEY) {
    if (!isAddress(body.account)) {
      throw new Error('body.account is not a valid Address')
    }
    return signer.sign191({ message: bodyString, account: body.account })
  }
  throw new Error('AuthenticationMethod not supported')
}

// Three attempts in all: the delays before the second and the third.
const RETRY_DELAYS_MS = [100, 150]

// Failures that may not happen again on another attempt. A 4xx answer would come back the same,
// and an abort is what the caller asked for.
const RETRIED_CODES: ReadonlySet<OdisErrorCode> = new Set([
  OdisErrorCode.FETCH,
  OdisErrorCode.SERVER,
  OdisErrorCode.RESPONSE,
  OdisErrorCode.TIMEOUT,
])

/**
 * Send any OdisRequest to the specified CombinerEndpoint for the given ServiceContext
 *
 * @remarks
 * Returns the checked answer, including one with `success: false`. Otherwise throws an `OdisError`
 * whose `code` says what failed. A request that gets no answer (`FETCH`), runs past `timeoutMs`
 * (`TIMEOUT`), gets a 5xx or another status outside 2xx and 4xx (`SERVER`) or a 2xx answer that
 * `isResponse` refuses (`RESPONSE`) is tried up to three times. A 4xx answer and
 * the caller's abort end the call at once.
 *
 * @param body OdisRequest to send in the body of the HTTP request.
 * @param context Contains service URL and public to determine which instance to contact.
 * @param endpoint The PNP endpoint to post to, `CombinerEndpoint.PNP_QUOTA` or `CombinerEndpoint.PNP_SIGN`
 * @param isResponse checks the shape of the answer, such as `isSignMessageResponse`
 * @param headers custom request headers corresponding to the type of OdisRequest (keyVersion, Authentication, etc.)
 * @param options Optional `signal` that aborts the call, and `timeoutMs` for each attempt
 */
export function queryOdis<R extends OdisRequest>(
  body: R,
  context: ServiceContext,
  endpoint: OdisQueryEndpoint,
  isResponse: (value: unknown) => value is OdisResponse<R>,
  headers: OdisRequestHeader<R>,
  options?: OdisQueryOptions,
): Promise<OdisResponse<R>>
// `extra` holds the arguments past `options` that a 5.x positional call from JavaScript passes.
export async function queryOdis<R extends OdisRequest>(
  body: R,
  context: ServiceContext,
  endpoint: OdisQueryEndpoint,
  isResponse: (value: unknown) => value is OdisResponse<R>,
  headers: OdisRequestHeader<R>,
  options?: OdisQueryOptions,
  ...extra: unknown[]
): Promise<OdisResponse<R>> {
  checkOptions('queryOdis', 6, options, extra)
  // A 5.x caller may pass a schema object here, or `undefined` where it imports a removed schema.
  // Either would fail only once the answer is in, after the signers had charged the query.
  if (typeof isResponse !== 'function') {
    throw new TypeError('queryOdis: isResponse must be a function')
  }
  const { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options ?? {}
  debug(`Posting to ${endpoint}`)

  // Every attempt sends the same body and headers. Signers charge a blinded query once per
  // account, so a retried sign request is not charged twice.
  const url = context.odisUrl + endpoint
  const request: RequestInit = {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  }

  for (let attempt = 0; ; attempt++) {
    try {
      return await queryOdisOnce(url, request, isResponse, signal, timeoutMs)
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt]
      if (!(error instanceof OdisError) || !RETRIED_CODES.has(error.code) || delay === undefined) {
        throw error
      }
      debug(`Attempt ${attempt + 1} failed with ${error.code}, retrying in ${delay} ms`)
      await backOff(delay, signal)
    }
  }
}

// One attempt, with an `AbortController` of its own that its time limit and the caller's signal
// abort. Both stay armed until the body is read, so a stall or an abort after the headers still
// ends the attempt.
async function queryOdisOnce<R extends OdisRequest>(
  url: string,
  request: RequestInit,
  isResponse: (value: unknown) => value is OdisResponse<R>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<OdisResponse<R>> {
  // The caller aborted before the call or while it waited to retry.
  throwIfAborted(signal)

  const attemptController = new AbortController()
  const forwardAbort = () => attemptController.abort(signal?.reason)
  // Before the timer, so that an `addEventListener` that throws leaves no timer armed.
  signal?.addEventListener('abort', forwardAbort)
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    // A reason of its own, so that a time-out reads differently from the caller's abort. Not a
    // DOMException, which React Native may lack.
    attemptController.abort(new Error(`attempt timed out after ${timeoutMs} ms`))
  }, timeoutMs)

  // A request or body read that failed without an answer. The code comes from which side
  // aborted, not from the error: React Native rejects an aborted fetch with a plain `TypeError`.
  const fetchError = (error: unknown): OdisError => {
    let code = OdisErrorCode.FETCH
    if (signal?.aborted) {
      code = OdisErrorCode.ABORTED
    } else if (timedOut) {
      code = OdisErrorCode.TIMEOUT
    }
    return new OdisError(code, `${ErrorMessages.ODIS_FETCH_ERROR}: ${String(error)}`, {
      cause: error,
    })
  }

  try {
    return await readAnswer(
      url,
      { ...request, signal: attemptController.signal },
      isResponse,
      fetchError,
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forwardAbort)
  }
}

async function readAnswer<R extends OdisRequest>(
  url: string,
  request: RequestInit,
  isResponse: (value: unknown) => value is OdisResponse<R>,
  fetchError: (error: unknown) => OdisError,
): Promise<OdisResponse<R>> {
  let res: Response
  try {
    res = await fetch(url, request)
  } catch (error) {
    throw fetchError(error)
  }

  if (!res.ok) {
    debug(`Response not okay. Status ${res.status}`)
    // Release the connection for the next attempt.
    try {
      await res.body?.cancel()
    } catch {
      // The status is what the caller needs to know; a body that fails to cancel changes nothing.
    }
    throw statusError(res.status)
  }

  let text: string
  try {
    text = await res.text()
  } catch (error) {
    throw fetchError(error)
  }

  debug('Response ok. Parsing.')
  let answer: unknown
  try {
    answer = JSON.parse(text)
  } catch (error) {
    throw new OdisError(OdisErrorCode.RESPONSE, ErrorMessages.ODIS_RESPONSE_ERROR, {
      status: res.status,
      cause: error,
    })
  }
  if (!isResponse(answer)) {
    throw new OdisError(OdisErrorCode.RESPONSE, ErrorMessages.ODIS_RESPONSE_ERROR, {
      status: res.status,
    })
  }
  return answer
}

function statusError(status: number): OdisError {
  switch (status) {
    case 400:
      return new OdisError(OdisErrorCode.BAD_INPUT, ErrorMessages.ODIS_INPUT_ERROR, { status })
    case 401:
      return new OdisError(OdisErrorCode.AUTH, ErrorMessages.ODIS_AUTH_ERROR, { status })
    case 403:
      return new OdisError(OdisErrorCode.QUOTA, ErrorMessages.ODIS_QUOTA_ERROR, { status })
    case 429:
      return new OdisError(OdisErrorCode.RATE_LIMIT, ErrorMessages.ODIS_RATE_LIMIT_ERROR, {
        status,
      })
    default:
      if (status >= 400 && status < 500) {
        return new OdisError(OdisErrorCode.CLIENT, `${ErrorMessages.ODIS_CLIENT_ERROR} ${status}`, {
          status,
        })
      }
      return new OdisError(OdisErrorCode.SERVER, `Unknown failure ${status}`, { status })
  }
}

// Waits `ms` before the next attempt, or less when the caller aborts.
function backOff(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done)
  })
}
