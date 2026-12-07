describe('@celo/identity', () => {
  it('exports exactly these values from its root', () => {
    expect(Object.keys(require('./index')).sort()).toEqual([
      'AuthenticationMethod',
      'CombinerEndpoint',
      'KEY_VERSION_HEADER',
      'OdisUtils',
      'PnpQuotaResponseSchema',
      'SignMessageResponseSchema',
      'WarningMessage',
      'signWithRawKey',
    ])
  })
})
