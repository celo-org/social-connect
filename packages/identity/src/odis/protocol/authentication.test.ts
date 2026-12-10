import { getMessageDigest, signWithRawKey } from './authentication'

// The DEK key the ODIS end-to-end tests register for their account.
const DEK_PRIVATE_KEY = '0xbf8a2b73baf8402f8fe906ad3f42b560bf14b39f7df7797ece9e293d6f162188'

// The order n of secp256k1.
const N = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'

const MESSAGE_0 =
  '[48,68,2,32,110,31,219,143,248,181,47,110,43,107,240,117,7,213,103,103,217,68,20,179,84,67,52,179,159,108,157,146,158,185,77,153,2,32,54,232,147,149,226,231,106,207,155,227,222,188,135,74,248,68,120,163,180,1,42,68,2,60,201,197,143,192,236,94,201,190]'
// 'message 1' has an s in the upper half of the curve order: 5.x did not normalise it.
const MESSAGE_1 =
  '[48,70,2,33,0,207,232,236,92,213,47,69,149,158,14,2,12,211,89,142,54,154,116,108,78,109,136,248,64,249,205,132,157,220,77,240,33,2,33,0,150,20,175,190,38,206,55,60,182,171,249,70,31,119,118,22,73,101,39,69,198,172,97,50,93,132,130,39,128,207,213,244]'

// The signers check DEK signatures over this digest and read them in this format, so neither may
// change; the signatures are pinned as 5.x made them.
describe('DEK request authentication', () => {
  it('signs the message digest as a JSON array of DER bytes', () => {
    expect(signWithRawKey('odis protocol vector', DEK_PRIVATE_KEY)).toEqual(
      '[48,69,2,33,0,215,154,41,223,123,118,41,212,34,67,163,158,104,182,157,192,171,135,201,176,183,119,136,100,128,249,218,27,243,56,166,215,2,32,101,138,95,152,172,138,105,207,10,97,29,225,7,11,222,184,33,132,193,122,222,136,199,237,233,101,1,56,182,238,122,5]',
    )
  })

  it('digests the JSON-encoded message with SHA-256', () => {
    expect(getMessageDigest('odis protocol vector')).toEqual(
      'd1ce3f7c9da98382e61951a547dbd49ae8d46a3d3173f79a081c7f1f014392b6',
    )
  })

  it('signs as 5.x did, with s in either half of the curve order', () => {
    expect(signWithRawKey('message 0', DEK_PRIVATE_KEY)).toEqual(MESSAGE_0)
    expect(signWithRawKey('message 1', DEK_PRIVATE_KEY)).toEqual(MESSAGE_1)
  })

  it.each([
    ['without 0x', DEK_PRIVATE_KEY.slice(2)],
    ['in upper case', '0x' + DEK_PRIVATE_KEY.slice(2).toUpperCase()],
    ['with an odd trailing nibble', DEK_PRIVATE_KEY + 'a'],
    ['with a non-hex suffix', DEK_PRIVATE_KEY + 'zz12'],
    ['with a trailing newline', DEK_PRIVATE_KEY + '\n'],
    ['with a leading zero byte', '0x00' + DEK_PRIVATE_KEY.slice(2)],
  ])('reads the key %s as the bare key', (_, key) => {
    expect(signWithRawKey('message 0', key)).toEqual(MESSAGE_0)
  })

  it.each([
    [
      'of 31 bytes',
      '0x' + DEK_PRIVATE_KEY.slice(4),
      '[48,69,2,33,0,252,91,66,168,53,255,43,247,228,169,200,142,205,0,19,70,42,205,26,197,35,243,162,102,195,185,70,70,227,236,23,191,2,32,77,197,159,236,243,245,127,70,26,164,9,90,41,131,253,15,246,110,15,123,188,173,124,179,78,196,228,47,153,35,33,237]',
    ],
    [
      'n + 1',
      '0x' + N.slice(0, -1) + '2',
      '[48,69,2,32,44,87,223,138,39,107,204,90,230,63,203,171,134,156,85,133,131,27,0,1,77,200,196,37,241,6,248,192,13,67,225,247,2,33,0,173,53,137,20,125,204,108,184,225,15,120,238,147,190,142,118,241,101,114,209,122,115,9,48,28,62,0,30,176,12,50,54]',
    ],
    [
      'of 40 bytes',
      '0x' + 'ff'.repeat(40),
      '[48,68,2,32,44,35,190,51,195,68,148,103,48,40,207,201,255,2,228,223,96,204,56,192,181,251,171,59,10,127,105,202,238,211,58,208,2,32,68,85,117,145,28,67,42,97,140,86,164,250,157,8,172,68,183,240,137,210,70,196,50,54,202,116,133,140,121,73,114,27]',
    ],
  ])('reads the key %s as the scalar 5.x signed with', (_, key, signature) => {
    expect(signWithRawKey('message 0', key)).toEqual(signature)
  })

  it.each([
    ['empty', ''],
    ['0x alone', '0x'],
    ['with a 0X prefix', '0X' + DEK_PRIVATE_KEY.slice(2)],
    ['of a single digit', '0'],
    ['with a leading space', ' ' + DEK_PRIVATE_KEY],
    ['n', '0x' + N],
    ['of zeros', '0x' + '0'.repeat(64)],
  ])('refuses the key %s, which reduces to zero and 5.x signed with the zero scalar', (_, key) => {
    expect(() => signWithRawKey('message 0', key)).toThrow(new Error('Invalid DEK private key'))
  })
})
