import { createHash } from 'crypto'
import debugFactory from 'debug'
import { Address, Hex } from 'viem'
import { BlsBlindingClient, WasmBlsBlindingClient } from './bls-blinding-client'
import { OdisError, OdisErrorCode, throwIfAborted } from './errors'
import {
  IdentifierPrefix,
  PEPPER_SEPARATOR,
  getIdentifierHash as baseGetIdentifierHash,
  getPrefixedIdentifier,
} from './identifier-hash'
import { BlindedSignatureOptions, checkOptions, ObfuscatedIdentifierOptions } from './options'
import {
  CombinerEndpoint,
  KEY_VERSION_HEADER,
  SignMessageRequest,
  SignMessageResponseSchema,
} from './protocol'
import {
  AuthSigner,
  AuthenticationMethod,
  EncryptionKeySigner,
  ServiceContext,
  getOdisPnpRequestAuth,
  queryOdis,
} from './query'
import { sha3 } from './sha3'

export type { BlindedSignatureOptions, ObfuscatedIdentifierOptions }

const debug = debugFactory('kit:odis:identifier')

// The E.164 rule that @celo/identity 5.x checked phone numbers against: a plus sign, then 2 to 15
// digits, the first not zero.
const E164_REGEX = /^\+[1-9][0-9]{1,14}$/
const isE164Number = (phoneNumber: string) => E164_REGEX.test(phoneNumber)

const PEPPER_CHAR_LENGTH = 13

// Docstring is duplicated in identifier-hash.ts; make sure to update in both places.
/**
 * Standardized prefixes for ODIS identifiers.
 *
 * @remarks These prefixes prevent collisions between off-chain identifiers.
 * i.e. if a user's instagram and twitter handles are the same,
 * these prefixes prevent the ODIS identifers from being the same.
 *
 * If you would like to use a prefix that isn't included, please put up a PR
 * adding it to @celo/identity (https://github.com/celo-org/social-connect/tree/main/packages/identity/src/odis/identifier-hash.ts)
 * to ensure interoperability with other projects. When adding new prefixes,
 * please use either the full platform name in all lowercase (e.g. 'facebook')
 * or DID methods https://w3c.github.io/did-spec-registries/#did-methods.
 * Make sure to add the expected value for the unit test case in
 * `https://github.com/celo-org/social-connect/tree/main/packages/identity/src/odis/identifier-hash.test.ts`,
 * otherwise the test will fail.
 *
 * The NULL prefix is included to allow projects to use the sdk without selecting
 * a predefined prefix or adding their own. Production use of the NULL prefix is
 * discouraged since identifiers will not be interoperable with other projects.
 * Please think carefully before using the NULL prefix.
 */
export { IdentifierPrefix }
// Docstring is duplicated in identifier-hash.ts; make sure to update in both places.
/**
 * Concatenates the identifierPrefix and plaintextIdentifier with the separator '://'
 *
 * @param plaintextIdentifier Off-chain identifier, ex: phone number, twitter handle, email, etc.
 * @param identifierPrefix Standardized prefix used to prevent collisions between identifiers
 */
export { getPrefixedIdentifier }
export { PEPPER_SEPARATOR }

/**
 * Steps from the private plaintext identifier to the obfuscated identifier, which can be made public.
 *
 * plaintext identifier: off-chain information, ex: phone number, twitter handle, email, etc.
 * blinded identifier: obtained by blinding the plaintext identifier
 * blinded signature: blinded identifier signed by ODIS
 * unblinded signatue: obtained by unblinding the blinded signature
 * pepper: unique secret, obtained by hashing the unblinded signature
 * obfuscated identifier: identifier used for on-chain attestations, obtained by hashing the plaintext identifier and pepper
 */

export interface IdentifierHashDetails {
  // plaintext off-chain phone number, twitter handle, email, etc.
  plaintextIdentifier: string
  // identifier obtained after hashing, used for on-chain attestations
  obfuscatedIdentifier: Hex
  // unique pepper obtained through ODIS
  pepper: string
  // raw signature from ODIS
  unblindedSignature: string
}

/**
 * Retrieve the obfuscated identifier for the provided plaintext identifier
 * Performs blinding, querying, and unblinding
 *
 * @remarks This function will send a request to ODIS, authorized by the provided signer.
 * This method consumes ODIS quota on the account provided by the signer.
 * You can use the DEK as your signer to decrease quota usage
 *
 * @param plaintextIdentifier Off-chain identifier, ex: phone number, twitter handle, email, etc.
 * @param identifierPrefix Standardized prefix used to prevent collisions between identifiers
 * @param account The address making the request to ODIS, from which quota will be charged
 * @param signer Object containing the private key used to authenticate the ODIS request
 * @param context Specifies which ODIS combiner url should be queried (i.e. mainnet or celo-sepolia)
 * @param options Optional `blindingFactor`, `blsBlindingClient`, `clientVersion`, `sessionID`,
 * `keyVersion`, `signal` and `timeoutMs`
 */
export function getObfuscatedIdentifier(
  plaintextIdentifier: string,
  identifierPrefix: IdentifierPrefix,
  account: Address,
  signer: AuthSigner,
  context: ServiceContext,
  options?: ObfuscatedIdentifierOptions,
): Promise<IdentifierHashDetails>
// `extra` holds the arguments past `options` that a 5.x positional call from JavaScript passes.
export async function getObfuscatedIdentifier(
  plaintextIdentifier: string,
  identifierPrefix: IdentifierPrefix,
  account: Address,
  signer: AuthSigner,
  context: ServiceContext,
  options?: ObfuscatedIdentifierOptions,
  ...extra: unknown[]
): Promise<IdentifierHashDetails> {
  checkOptions('getObfuscatedIdentifier', 6, options, extra)
  // A signal that has fired ends the call before a wallet is asked to sign.
  throwIfAborted(options?.signal)
  // The blinding settings stay here; the rest goes with the signature request.
  const { blindingFactor, blsBlindingClient, ...signatureOptions } = options ?? {}
  debug('Getting identifier pepper')

  let seed: Buffer | undefined
  if (blindingFactor) {
    seed = Buffer.from(blindingFactor)
  } else if (signer.authenticationMethod === AuthenticationMethod.ENCRYPTION_KEY) {
    seed = Buffer.from((signer as EncryptionKeySigner).rawKey)
  }

  // Fallback to using Wasm version if not specified
  let blindingClient = blsBlindingClient
  if (!blindingClient) {
    debug('No BLSBlindingClient found, using WasmBlsBlindingClient')
    blindingClient = new WasmBlsBlindingClient(context.odisPubKey)
  }

  const base64BlindedMessage = await getBlindedIdentifier(
    plaintextIdentifier,
    identifierPrefix,
    blindingClient,
    seed,
  )

  const base64BlindSig = await getBlindedIdentifierSignature(
    account,
    signer,
    context,
    base64BlindedMessage,
    signatureOptions,
  )

  return getObfuscatedIdentifierFromSignature(
    plaintextIdentifier,
    identifierPrefix,
    base64BlindSig,
    blindingClient,
  )
}

/**
 * Blinds the plaintext identifier in preparation for the ODIS request
 *
 * @remarks Caller should use the same blsBlindingClient instance for unblinding
 *
 * @param plaintextIdentifier Off-chain identifier, ex: phone number, twitter handle, email, etc.
 * @param identifierPrefix Standardized prefix used to prevent collisions between identifiers
 * @param blsBlindingClient Optional Performs blinding and unblinding, defaults to WasmBlsBlindingClient
 * @param seed Optional bytes generated from the blindingFactor, if provided
 */
export async function getBlindedIdentifier(
  plaintextIdentifier: string,
  identifierPrefix: IdentifierPrefix,
  blsBlindingClient: BlsBlindingClient,
  seed?: Uint8Array,
): Promise<string> {
  debug('Retrieving blinded message')
  // phone number identifiers don't have prefixes in the blinding stage
  // to maintain backwards compatibility wih ASv1
  let identifier = getPrefixedIdentifier(plaintextIdentifier, identifierPrefix)
  if (identifierPrefix === IdentifierPrefix.PHONE_NUMBER) {
    if (!isE164Number(plaintextIdentifier)) {
      // The number stays out of the message, which callers may log or report.
      throw new Error('Invalid phone number, expected E.164 format')
    }
    identifier = plaintextIdentifier
  }
  return blsBlindingClient.blindMessage(Buffer.from(identifier).toString('base64'), seed)
}

/**
 * Query ODIS for the blinded signature
 *
 * @remarks
 * Response can be passed into getObfuscatedIdentifierFromSignature
 * to retrieve the obfuscated identifier
 *
 * @param account The address making the request to ODIS, from which quota will be charged
 * @param signer Object containing the private key used to authenticate the ODIS request
 * @param context Specifies which ODIS combiner url should be queried (i.e. mainnet or celo-sepolia)
 * @param base64BlindedMessage The blinded prefixed identifier to be sent to ODIS
 * @param options Optional `clientVersion`, `sessionID`, `keyVersion`, `signal` and `timeoutMs`
 */
export function getBlindedIdentifierSignature(
  account: Address,
  signer: AuthSigner,
  context: ServiceContext,
  base64BlindedMessage: string,
  options?: BlindedSignatureOptions,
): Promise<string>
// `extra` holds the arguments past `options` that a 5.x positional call from JavaScript passes.
export async function getBlindedIdentifierSignature(
  account: Address,
  signer: AuthSigner,
  context: ServiceContext,
  base64BlindedMessage: string,
  options?: BlindedSignatureOptions,
  ...extra: unknown[]
): Promise<string> {
  checkOptions('getBlindedIdentifierSignature', 5, options, extra)
  const { clientVersion, sessionID, keyVersion, signal, timeoutMs } = options ?? {}
  throwIfAborted(signal)
  const body: SignMessageRequest = {
    account,
    blindedQueryPhoneNumber: base64BlindedMessage,
    version: clientVersion,
    authenticationMethod: signer.authenticationMethod,
    sessionID,
  }

  const response = await queryOdis(
    body,
    context,
    CombinerEndpoint.PNP_SIGN,
    SignMessageResponseSchema,
    {
      [KEY_VERSION_HEADER]: keyVersion?.toString(),
      Authorization: await getOdisPnpRequestAuth(body, signer),
    },
    { signal, timeoutMs },
  )

  if (!response.success) {
    throw new OdisError(OdisErrorCode.REFUSED, response.error)
  }

  return response.signature
}

/**
 * Unblind the response and return the obfuscated identifier
 *
 * @param plaintextIdentifier Off-chain identifier, ex: phone number, twitter handle, email, etc.
 * @param identifierPrefix Standardized prefix used to prevent collisions between identifiers
 * @param base64BlindedSignature The blinded signed identifier returned by ODIS
 * @param blsBlindingClient Optional Performs blinding and unblinding, defaults to WasmBlsBlindingClient
 */
export async function getObfuscatedIdentifierFromSignature(
  plaintextIdentifier: string,
  identifierPrefix: IdentifierPrefix,
  base64BlindedSignature: string,
  blsBlindingClient: BlsBlindingClient,
): Promise<IdentifierHashDetails> {
  debug('Retrieving unblinded signature')
  const base64UnblindedSig = await blsBlindingClient.unblindAndVerifyMessage(base64BlindedSignature)
  const sigBuf = Buffer.from(base64UnblindedSig, 'base64')

  debug('Converting sig to pepper')
  const pepper = getPepperFromThresholdSignature(sigBuf)
  const obfuscatedIdentifier = getIdentifierHash(plaintextIdentifier, identifierPrefix, pepper)
  return {
    plaintextIdentifier,
    obfuscatedIdentifier,
    pepper,
    unblindedSignature: base64UnblindedSig,
  }
}

/**
 * Generates final identifier that is published on-chain.
 *
 * @remarks
 * Concatenates the plaintext prefixed identifier with the pepper derived by hashing the unblinded
 * signature returned by ODIS.
 *
 * @param plaintextIdentifier Off-chain identifier, ex: phone number, twitter handle, email, etc.
 * @param identifierPrefix Standardized prefix used to prevent collisions between identifiers
 * @param pepper Hash of the unblinded signature returned by ODIS
 */
export const getIdentifierHash = (
  plaintextIdentifier: string,
  identifierPrefix: IdentifierPrefix,
  pepper: string,
): Hex => {
  // sha3 answers null only for a string that is empty once the zero bytes at its ends are trimmed,
  // and every value hashed here contains '://' or the pepper separator, so this is the 0x-prefixed
  // hash.
  return baseGetIdentifierHash(sha3, plaintextIdentifier, identifierPrefix, pepper) as Hex
}

/**
 * This is the algorithm that creates a pepper from the unblinded message signatures
 * It simply hashes it with sha256 and encodes it to hex
 *
 * @remarks Currently uses 13 chars for a 78 bit pepper
 *
 * @param sigBuf Unblinded signature returned by ODIS
 */
export function getPepperFromThresholdSignature(sigBuf: Uint8Array) {
  return createHash('sha256')
    .update(Uint8Array.from(sigBuf))
    .digest('base64')
    .slice(0, PEPPER_CHAR_LENGTH)
}
