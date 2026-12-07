const test = require('node:test')
const assert = require('node:assert/strict')
const { isGplOnly } = require('./check-licenses')

test('licences that can only be used under GPL or AGPL terms fail', () => {
  for (const licence of [
    'GPL-3.0',
    'GPL-2.0-or-later',
    'AGPL-3.0-only',
    'GPL',
    '(GPL-2.0 OR GPL-3.0)',
    '(MIT AND GPL-3.0)',
    '(MIT OR BSD-3-Clause) AND GPL-2.0',
  ]) {
    assert.equal(isGplOnly(licence), true, licence)
  }
})

test('LGPL, licences without GPL and choices with a non-GPL option pass', () => {
  for (const licence of [
    'MIT',
    'LGPL-3.0',
    'lgpl-2.1',
    '(MIT OR GPL-3.0-or-later)',
    '(BSD-3-Clause OR GPL-2.0)',
    '(LGPL-2.1 OR GPL-3.0)',
    'MIT OR (GPL-2.0 AND BSD-3-Clause)',
    'SEE LICENSE IN LICENSE',
  ]) {
    assert.equal(isGplOnly(licence), false, licence)
  }
})

test('a package without a licence passes', () => {
  assert.equal(isGplOnly(undefined), false)
  assert.equal(isGplOnly(''), false)
})
