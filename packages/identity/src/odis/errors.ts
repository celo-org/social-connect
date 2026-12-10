/** What failed in an exchange with ODIS. */
export enum OdisErrorCode {
  QUOTA = 'quota', // 403
  RATE_LIMIT = 'rateLimit', // 429
  BAD_INPUT = 'badInput', // 400
  AUTH = 'auth', // 401
  CLIENT = 'client', // any other 4xx
  SERVER = 'server', // 5xx and any other non-2xx
  FETCH = 'fetch', // the request failed without an answer
  TIMEOUT = 'timeout', // an attempt ran past its time limit
  ABORTED = 'aborted', // the caller's signal fired
  RESPONSE = 'response', // a 2xx body that is not JSON or fails the answer check
  REFUSED = 'refused', // a 2xx answer with success: false, thrown by the wrappers
}

export enum ErrorMessages {
  ODIS_QUOTA_ERROR = 'odisQuotaError',
  ODIS_RATE_LIMIT_ERROR = 'odisRateLimitError',
  ODIS_INPUT_ERROR = 'odisBadInputError',
  ODIS_AUTH_ERROR = 'odisAuthError',
  ODIS_CLIENT_ERROR = 'Unknown Client Error',
  ODIS_FETCH_ERROR = 'odisFetchError',
  ODIS_RESPONSE_ERROR = 'odisResponseError',
}

/**
 * An exchange with ODIS failed. `code` says how. `message` is what callers match on: a fixed
 * string such as `odisQuotaError`, `odisFetchError: ` followed by the runtime's error, or the
 * error of an answer with `success: false`.
 */
export class OdisError extends Error {
  readonly code: OdisErrorCode
  // `declare` emits no class field, so an error without a status has no `status` property.
  declare readonly status?: number // the HTTP status, for a status error and for RESPONSE

  constructor(
    code: OdisErrorCode,
    message: string,
    { status, cause }: { status?: number; cause?: unknown } = {},
  ) {
    // Error sets `cause` whenever its options hold the key, so leave them out without a cause.
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'OdisError'
    this.code = code
    if (status !== undefined) {
      this.status = status
    }
  }
}

/** Throws an `OdisError` of code `ABORTED` when the caller's signal has fired. */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new OdisError(
      OdisErrorCode.ABORTED,
      `${ErrorMessages.ODIS_FETCH_ERROR}: ${String(signal.reason)}`,
      { cause: signal.reason },
    )
  }
}
