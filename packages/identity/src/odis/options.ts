import type { BlsBlindingClient } from './bls-blinding-client'

// Every field also takes `undefined`, so that a caller compiling with `exactOptionalPropertyTypes`
// can pass a value that may be unset, such as `{ sessionID }` with a `string | undefined`.

/** Optional settings of a query to ODIS. */
export interface OdisQueryOptions {
  /**
   * Ends the call when it fires, with an `OdisError` of code `ABORTED`. A signal that has already
   * fired ends the call before it blinds, signs or sends anything. An abort is not retried.
   */
  signal?: AbortSignal | undefined
  /**
   * Time limit of each attempt in milliseconds, an integer from 1 to 2147483647. Default 10000.
   * An attempt that runs out fails with code `TIMEOUT`, which is retried.
   */
  timeoutMs?: number | undefined
}

export interface PnpQuotaOptions extends OdisQueryOptions {
  /** The client software version, sent as the request's `version`. */
  clientVersion?: string | undefined
  /** Used to track user sessions across the client and ODIS. */
  sessionID?: string | undefined
}

export interface BlindedSignatureOptions extends PnpQuotaOptions {
  /** For testing. Specifies which version key ODIS should use. */
  keyVersion?: number | undefined
}

export interface ObfuscatedIdentifierOptions extends BlindedSignatureOptions {
  /**
   * Private seed used to blind the identifier before it is sent to ODIS. Without it, an
   * `EncryptionKeySigner`'s DEK is the seed, and otherwise the blinding client picks one.
   */
  blindingFactor?: string | undefined
  /** Performs blinding and unblinding, defaults to `WasmBlsBlindingClient`. */
  blsBlindingClient?: BlsBlindingClient | undefined
}

export const DEFAULT_TIMEOUT_MS = 10_000

// Node runs a longer `setTimeout` delay after 1 ms.
const MAX_TIMEOUT_MS = 2_147_483_647

/**
 * Throws a `TypeError` when `fn` got arguments past the `declared` ones (`extra`), options that
 * are not a plain object, options with an `abortController` key, a `timeoutMs` out of range, or a
 * `signal` without `addEventListener`.
 *
 * A 5.x positional call from JavaScript would otherwise lose its arguments without a word: a
 * blinding factor passed sixth becomes `options`, a string whose fields all read as `undefined`,
 * and a caller who relied on it for replays would pay quota on every call.
 */
export function checkOptions(
  fn: string,
  declared: number,
  options: unknown,
  extra: readonly unknown[],
): void {
  if (extra.length > 0) {
    throw new TypeError(
      `${fn} takes at most ${declared} arguments; pass optional settings in the options object`,
    )
  }
  if (options === undefined) {
    return
  }
  if (!isPlainObject(options)) {
    throw new TypeError(`${fn}: options must be a plain object`)
  }
  // A 5.x caller may write `{ abortController }` where `{ signal: abortController.signal }`
  // belongs. TypeScript refuses the key only in an object literal; anywhere else the call would
  // ignore it, and the caller's abort would never fire.
  if ('abortController' in options) {
    throw new TypeError(`${fn}: use options.signal instead of options.abortController`)
  }
  const { signal, timeoutMs } = options as OdisQueryOptions
  if (
    timeoutMs !== undefined &&
    !(Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= MAX_TIMEOUT_MS)
  ) {
    throw new TypeError(`timeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}`)
  }
  // A 5.x caller may pass the `AbortController` itself, which would fail only once the request is
  // signed. The check looks for `addEventListener`, not `instanceof AbortSignal`, so that a
  // polyfill's signal passes.
  if (signal !== undefined && !hasAddEventListener(signal)) {
    throw new TypeError(`${fn}: options.signal must be an AbortSignal`)
  }
}

function hasAddEventListener(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { addEventListener?: unknown }).addEventListener === 'function'
  )
}

// An object literal or `Object.create(null)`, not a string, array or class instance such as an
// `AbortController`.
function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
