import { sha3 } from './sha3'

// Every hash here is what soliditySha3({ type: 'string', value }) of web3-utils 1.10.4 answers.
const ALICE = '0x9c0257114eb9399a2985f8e75dad7600c5d89fe3824ffa99ec1c3eb8bf3b0501'

describe('sha3', () => {
  it('trims zero bytes at both ends', () => {
    expect(sha3('alice')).toBe(ALICE)
    expect(sha3('alice\0')).toBe(ALICE)
    expect(sha3('\0alice')).toBe(ALICE)
  })

  it('keeps a zero byte inside the string', () => {
    expect(sha3('a\0b')).toBe('0xfe287a854aeacab1d236b782370b69c9ef4d8ff0b8e59d6fc1926a96f79f17fa')
  })

  it('answers null for a string that is empty once its zero bytes are trimmed', () => {
    expect(sha3('')).toBeNull()
    expect(sha3('\0')).toBeNull()
    expect(sha3('\0\0')).toBeNull()
  })

  it('hashes the UTF-8 encoding of characters outside ASCII', () => {
    expect(sha3('a😀b')).toBe('0x87556ba4efd88839907464705a5089310205def5ca1cc4685e5b967c6253a31e')
    expect(sha3('Zürich ñandú')).toBe(
      '0xf27ff53d52402680bf6e2477334fb2cee2052bc716326a05e621e55b6083a66d',
    )
  })

  it('throws for a lone surrogate, in the middle or at the end of the string', () => {
    expect(() => sha3('a\uD800b')).toThrow(new Error('Lone surrogate U+D800 is not a scalar value'))
    expect(() => sha3('a\uD800')).toThrow(new Error('Lone surrogate U+D800 is not a scalar value'))
    expect(() => sha3('a\uDC00b')).toThrow(new Error('Lone surrogate U+DC00 is not a scalar value'))
  })
})
