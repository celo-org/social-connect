import { keccak256, stringToBytes } from 'viem'

/**
 * Hashes a string as `soliditySha3({ type: 'string', value })` of web3-utils 1.10.4 does:
 * keccak256 of its UTF-8 encoding, with three rules of web3-utils' own.
 * - A lone surrogate throws, because it has no UTF-8 encoding.
 * - Zero bytes at both ends of the encoding are trimmed. Zero bytes inside it stay.
 * - A string that is empty once trimmed answers `null`.
 *
 * The rules are kept so that identifier hashes stay what @celo/identity 5.x computed: an
 * attestation is stored under the identifier hash, and another hash no longer finds it.
 */
export function sha3(value: string): string | null {
  throwOnLoneSurrogate(value)
  const bytes = stringToBytes(value)
  let start = 0
  let end = bytes.length
  while (start < end && bytes[start] === 0) start++
  while (end > start && bytes[end - 1] === 0) end--
  if (start === end) return null
  return keccak256(bytes.subarray(start, end))
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff

// TextEncoder would encode a lone surrogate as U+FFFD; web3-utils throws this error instead.
function throwOnLoneSurrogate(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (isHighSurrogate(code) && i + 1 < value.length && isLowSurrogate(value.charCodeAt(i + 1))) {
      i++
    } else if (isHighSurrogate(code) || isLowSurrogate(code)) {
      throw new Error(`Lone surrogate U+${code.toString(16).toUpperCase()} is not a scalar value`)
    }
  }
}
