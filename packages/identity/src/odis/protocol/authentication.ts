import { secp256k1 } from '@noble/curves/secp256k1'
import crypto from 'crypto'

export function getMessageDigest(message: string) {
  return crypto.createHash('sha256').update(JSON.stringify(message)).digest('hex')
}

// Signs a request with a DEK, as the signers' DEK signature check expects it.
export function signWithRawKey(msg: string, rawKey: string) {
  // Reads the key as 5.x did, so every key 5.x read as a nonzero scalar still signs: the hex
  // decoding stops at the first pair that is not hex, and a number of n or more reduces modulo n.
  const bytes = Buffer.from(rawKey.startsWith('0x') ? rawKey.slice(2) : rawKey, 'hex')
  const scalar = bytes.length === 0 ? 0n : BigInt('0x' + bytes.toString('hex')) % secp256k1.CURVE.n
  if (scalar === 0n) throw new Error('Invalid DEK private key')
  // lowS: false keeps an s in the upper half of the curve order, so each signature is the one
  // 5.x made, byte for byte.
  const signature = secp256k1.sign(getMessageDigest(msg), scalar, { lowS: false })
  return JSON.stringify(Array.from(signature.toDERRawBytes()))
}
