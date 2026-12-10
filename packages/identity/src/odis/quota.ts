import { Address } from '@celo/base'
import { OdisError, OdisErrorCode, throwIfAborted } from './errors'
import { checkOptions, PnpQuotaOptions } from './options'
import { CombinerEndpoint, PnpQuotaRequest, PnpQuotaResponseSchema } from './protocol'
import { AuthSigner, getOdisPnpRequestAuth, queryOdis, ServiceContext } from './query'

export type { PnpQuotaOptions }

export interface PnpClientQuotaStatus {
  version: string
  performedQueryCount: number
  totalQuota: number
  remainingQuota: number
  warnings?: string[]
}

/**
 * Query the ODIS quota status of a given account
 *
 * @param account The address whose ODIS quota we are querying
 * @param signer Object containing the private key used to authenticate the ODIS request
 * @param context Specifies which ODIS combiner url should be queried (i.e. mainnet or celo-sepolia)
 * @param options Optional `clientVersion`, `sessionID`, `signal` and `timeoutMs`
 */
export function getPnpQuotaStatus(
  account: Address,
  signer: AuthSigner,
  context: ServiceContext,
  options?: PnpQuotaOptions,
): Promise<PnpClientQuotaStatus>
// `extra` holds the arguments past `options` that a 5.x positional call from JavaScript passes.
export async function getPnpQuotaStatus(
  account: Address,
  signer: AuthSigner,
  context: ServiceContext,
  options?: PnpQuotaOptions,
  ...extra: unknown[]
): Promise<PnpClientQuotaStatus> {
  checkOptions('getPnpQuotaStatus', 4, options, extra)
  const { clientVersion, sessionID, signal, timeoutMs } = options ?? {}
  throwIfAborted(signal)
  const body: PnpQuotaRequest = {
    account,
    version: clientVersion,
    authenticationMethod: signer.authenticationMethod,
    sessionID,
  }

  const response = await queryOdis(
    body,
    context,
    CombinerEndpoint.PNP_QUOTA,
    PnpQuotaResponseSchema,
    {
      Authorization: await getOdisPnpRequestAuth(body, signer),
    },
    { signal, timeoutMs },
  )

  if (response.success) {
    return {
      version: response.version,
      performedQueryCount: response.performedQueryCount,
      totalQuota: response.totalQuota,
      remainingQuota: response.totalQuota - response.performedQueryCount,
      warnings: response.warnings,
    }
  }

  throw new OdisError(OdisErrorCode.REFUSED, response.error)
}
