import { OdisRequest, PnpQuotaRequest, SignMessageRequest } from './requests'

export interface PnpQuotaStatus {
  performedQueryCount: number
  // all time total quota
  totalQuota: number
}

export interface SignMessageResponseSuccess extends PnpQuotaStatus {
  success: true
  version: string
  signature: string
  warnings?: string[]
}

export interface SignMessageResponseFailure {
  success: false
  version: string
  error: string
  // These fields are occasionally provided by the signer but not the combiner
  // because the combiner separates failure/success responses before processing states.
  // => If the signer response fails, then it's irrelevant if that signer returned quota values,
  // since these won't be used in the quota calculation anyways.
  // Changing this is more involved; TODO(future) https://github.com/celo-org/celo-monorepo/issues/9826
  performedQueryCount?: number
  totalQuota?: number
}

export type SignMessageResponse = SignMessageResponseSuccess | SignMessageResponseFailure

export interface PnpQuotaResponseSuccess extends PnpQuotaStatus {
  success: true
  version: string
  warnings?: string[]
}

export interface PnpQuotaResponseFailure {
  success: false
  version: string
  error: string
}

export type PnpQuotaResponse = PnpQuotaResponseSuccess | PnpQuotaResponseFailure

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOptionalNumber(value: unknown): value is number | undefined {
  return value === undefined || typeof value === 'number'
}

function isOptionalStringArray(value: unknown): value is string[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every((v) => typeof v === 'string'))
}

function hasQuotaStatus(value: Record<string, unknown>): boolean {
  return typeof value.performedQueryCount === 'number' && typeof value.totalQuota === 'number'
}

/**
 * Checks the shape of a combiner's answer to a sign request. Unknown fields are allowed.
 */
export function isSignMessageResponse(value: unknown): value is SignMessageResponse {
  if (!isRecord(value) || typeof value.version !== 'string') {
    return false
  }
  if (value.success === true) {
    return (
      typeof value.signature === 'string' &&
      hasQuotaStatus(value) &&
      isOptionalStringArray(value.warnings)
    )
  }
  if (value.success === false) {
    return (
      typeof value.error === 'string' &&
      isOptionalNumber(value.performedQueryCount) &&
      isOptionalNumber(value.totalQuota)
    )
  }
  return false
}

/**
 * Checks the shape of a combiner's answer to a quota request. Unknown fields are allowed.
 */
export function isPnpQuotaResponse(value: unknown): value is PnpQuotaResponse {
  if (!isRecord(value) || typeof value.version !== 'string') {
    return false
  }
  if (value.success === true) {
    return hasQuotaStatus(value) && isOptionalStringArray(value.warnings)
  }
  if (value.success === false) {
    return typeof value.error === 'string'
  }
  return false
}

export type OdisResponse<R extends OdisRequest = OdisRequest> = R extends SignMessageRequest
  ? SignMessageResponse
  : R extends PnpQuotaRequest
    ? PnpQuotaResponse
    : never
