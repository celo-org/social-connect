import debugFactory from 'debug'
import { isLeft } from 'fp-ts/lib/Either'
import * as t from 'io-ts'
import { Address, Hex, isAddress, SignableMessage } from 'viem'
import { OdisError, OdisErrorCode } from './errors'
import {
  AuthenticationMethod,
  CombinerEndpoint,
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

// Re-export types and aliases to maintain backwards compatibility.
export { AuthenticationMethod, OdisError, OdisErrorCode, signWithRawKey }
export type { OdisRequest }

export enum ErrorMessages {
  ODIS_QUOTA_ERROR = 'odisQuotaError',
  ODIS_RATE_LIMIT_ERROR = 'odisRateLimitError',
  ODIS_INPUT_ERROR = 'odisBadInputError',
  ODIS_AUTH_ERROR = 'odisAuthError',
  ODIS_CLIENT_ERROR = 'Unknown Client Error',
  ODIS_FETCH_ERROR = 'odisFetchError',
  ODIS_RESPONSE_ERROR = 'odisResponseError',
}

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
 * whose `code` says what failed. A request that gets no answer, a 5xx or a 2xx answer that does
 * not match the response schema is tried up to three times.
 *
 * @param body OdisRequest to send in the body of the HTTP request.
 * @param context Contains service URL and public to determine which instance to contact.
 * @param endpoint Endpoint to query
 * @param responseSchema io-ts schema to ensure type safety of responses
 * @param headers custom request headers corresponding to the type of OdisRequest (keyVersion, Authentication, etc.)
 */
export async function queryOdis<R extends OdisRequest>(
  body: R,
  context: ServiceContext,
  endpoint: CombinerEndpoint,
  responseSchema: t.Type<OdisResponse<R>, OdisResponse<R>, unknown>,
  headers: OdisRequestHeader<R>,
  abortController?: AbortController,
): Promise<OdisResponse<R>> {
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
    signal: abortController?.signal,
  }

  for (let attempt = 0; ; attempt++) {
    try {
      return await queryOdisOnce(url, request, responseSchema, abortController)
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt]
      if (!(error instanceof OdisError) || !RETRIED_CODES.has(error.code) || delay === undefined) {
        throw error
      }
      debug(`Attempt ${attempt + 1} failed with ${error.code}, retrying in ${delay} ms`)
      await sleep(delay)
    }
  }
}

async function queryOdisOnce<R extends OdisRequest>(
  url: string,
  request: RequestInit,
  responseSchema: t.Type<OdisResponse<R>, OdisResponse<R>, unknown>,
  abortController: AbortController | undefined,
): Promise<OdisResponse<R>> {
  let res: Response
  try {
    res = await fetch(url, request)
  } catch (error) {
    throw fetchError(error, abortController)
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
    throw fetchError(error, abortController)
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
  const decoding = responseSchema.decode(answer)
  if (isLeft(decoding)) {
    throw new OdisError(OdisErrorCode.RESPONSE, ErrorMessages.ODIS_RESPONSE_ERROR, {
      status: res.status,
    })
  }
  return decoding.right
}

// A request or body read that failed without an answer. Only the caller's own signal tells an
// abort apart: React Native rejects an aborted fetch with a plain `TypeError`.
function fetchError(error: unknown, abortController: AbortController | undefined): OdisError {
  const code = abortController?.signal.aborted ? OdisErrorCode.ABORTED : OdisErrorCode.FETCH
  return new OdisError(code, `${ErrorMessages.ODIS_FETCH_ERROR}: ${String(error)}`, {
    cause: error,
  })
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
