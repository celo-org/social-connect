import { isPnpQuotaResponse, isSignMessageResponse } from './responses'

const quotaSuccess = {
  success: true,
  version: '3.1.2',
  performedQueryCount: 2,
  totalQuota: 10,
  warnings: ['CELO_ODIS_WARN_06 SIGNER Discrepancy found in signers quota measurements'],
}
const quotaFailure = {
  success: false,
  version: '3.1.2',
  error: 'CELO_ODIS_WARN_02 BAD_INPUT Missing or invalid authentication',
}
const signSuccess = {
  success: true,
  version: '3.1.2',
  signature: 'MAAAAAAAAADDilSaA/JGqYYvjiIgeDfmsT1lAg5Hw1+FYG/k/tDDXQ==',
  performedQueryCount: 3,
  totalQuota: 10,
}
const signFailure = {
  success: false,
  version: '3.1.2',
  error: 'CELO_ODIS_WARN_03 QUOTA Requester exceeded service query quota',
  performedQueryCount: 10,
  totalQuota: 10,
}

describe.each([
  ['isPnpQuotaResponse', isPnpQuotaResponse, quotaSuccess, quotaFailure],
  ['isSignMessageResponse', isSignMessageResponse, signSuccess, signFailure],
])('%s', (_name, isResponse, success, failure) => {
  it('accepts a success body', () => {
    expect(isResponse(success)).toBe(true)
  })

  it('accepts a failure body', () => {
    expect(isResponse(failure)).toBe(true)
  })

  it('accepts unknown fields in both branches', () => {
    expect(isResponse({ ...success, extra: 1 })).toBe(true)
    expect(isResponse({ ...failure, extra: 1 })).toBe(true)
  })

  it('refuses values that are not objects', () => {
    expect(isResponse(null)).toBe(false)
    expect(isResponse(undefined)).toBe(false)
    expect(isResponse([success])).toBe(false)
    expect(isResponse(JSON.stringify(success))).toBe(false)
  })

  it('refuses a success flag that is not a boolean', () => {
    expect(isResponse({ ...success, success: 'true' })).toBe(false)
    expect(isResponse({ ...failure, success: 'false' })).toBe(false)
  })

  it('refuses a missing version in both branches', () => {
    expect(isResponse({ ...success, version: undefined })).toBe(false)
    expect(isResponse({ ...failure, version: undefined })).toBe(false)
  })

  it('checks warnings', () => {
    expect(isResponse({ ...success, warnings: [1] })).toBe(false)
    expect(isResponse({ ...success, warnings: 'warning' })).toBe(false)
    expect(isResponse({ ...success, warnings: undefined })).toBe(true)
    expect(isResponse({ ...success, warnings: [] })).toBe(true)
  })

  it('refuses a failure without error', () => {
    expect(isResponse({ ...failure, error: undefined })).toBe(false)
    expect(isResponse({ ...failure, error: 1 })).toBe(false)
  })
})

describe('isPnpQuotaResponse', () => {
  it('refuses a success body without totalQuota', () => {
    expect(isPnpQuotaResponse({ ...quotaSuccess, totalQuota: undefined })).toBe(false)
  })

  it('refuses a success body with performedQueryCount that is not a number', () => {
    expect(isPnpQuotaResponse({ ...quotaSuccess, performedQueryCount: '2' })).toBe(false)
  })
})

describe('isSignMessageResponse', () => {
  it('refuses a success body without signature', () => {
    expect(isSignMessageResponse({ ...signSuccess, signature: undefined })).toBe(false)
  })

  it('refuses a success body without totalQuota', () => {
    expect(isSignMessageResponse({ ...signSuccess, totalQuota: undefined })).toBe(false)
  })

  it('checks the quota fields of a failure', () => {
    expect(isSignMessageResponse({ ...signFailure, performedQueryCount: '1' })).toBe(false)
    expect(isSignMessageResponse({ ...signFailure, totalQuota: '1' })).toBe(false)
    expect(isSignMessageResponse({ ...signFailure, performedQueryCount: undefined })).toBe(true)
    const { performedQueryCount, totalQuota, ...bare } = signFailure
    expect(isSignMessageResponse(bare)).toBe(true)
  })
})
