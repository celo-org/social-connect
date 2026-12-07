// Fails when a package in the lockfile can only be used under GPL or AGPL terms. LGPL passes, and
// so does a choice that offers a licence without GPL, such as "(MIT OR GPL-3.0-or-later)".
// Dev dependencies count too: Yarn cannot list production dependencies on their own.
const { execFileSync } = require('node:child_process')

// GPL-2.0, GPL-3.0-or-later, AGPL-3.0, a bare "GPL"; not LGPL-3.0.
const GPL = /(^|[^a-z])a?gpl/i

// Splits an SPDX expression into the options its top-level OR offers. "(A OR B) AND C" is one
// option, so a GPL term anywhere in it makes the whole option count as GPL.
function licenceOptions(expression) {
  let text = expression.trim()
  while (text.startsWith('(') && closingParenthesis(text) === text.length - 1) {
    text = text.slice(1, -1).trim()
  }
  const options = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') depth--
    else if (depth === 0 && /^\sOR\s/i.test(text.slice(i, i + 4))) {
      options.push(text.slice(start, i).trim())
      start = i + 4
    }
  }
  options.push(text.slice(start).trim())
  return options
}

function closingParenthesis(text) {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return i
  }
  return -1
}

function isGplOnly(licence) {
  if (typeof licence !== 'string' || licence.trim() === '') return false
  return licenceOptions(licence).every((option) => GPL.test(option))
}

function main() {
  const output = execFileSync('yarn', ['info', '--all', '--recursive', '--manifest', '--json'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  const packages = output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
  const gplOnly = packages.filter((pkg) => isGplOnly(pkg.children?.Manifest?.License))
  for (const pkg of gplOnly) {
    console.error(`${pkg.value}: ${pkg.children.Manifest.License}`)
  }
  if (gplOnly.length > 0) {
    console.error(`${gplOnly.length} package(s) can only be used under GPL or AGPL terms.`)
    process.exit(1)
  }
  console.log(`Checked ${packages.length} packages: none is GPL or AGPL only.`)
}

if (require.main === module) {
  main()
}

module.exports = { isGplOnly }
