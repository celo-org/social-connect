#!/usr/bin/env bash
# Checks @celo/identity as npm publishes it: packs it, lints the tarball, installs it in a scratch
# project outside the repo and loads every entry point through require, import and TypeScript.
# Run it as `yarn workspace @celo/identity run check:package`, which puts publint and attw on the
# PATH. The install needs the npm registry.
set -euo pipefail

package_dir=$(cd "$(dirname "$0")/.." && pwd)
# The consumer compiles with the repo's TypeScript, so it is resolved before leaving the repo.
tsc=$(cd "$package_dir" && node -p "require.resolve('typescript/bin/tsc')")

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
log=$scratch/check.log

# Prints the log of the check that failed, then names the check, and stops.
fail() {
  cat "$log" >&2
  echo "check-package: FAILED: $1" >&2
  exit 1
}

# Runs a check's command with its output in the log.
run() {
  local check=$1
  shift
  "$@" > "$log" 2>&1 || fail "$check"
}

# Runs a check's command like run, and also fails the check when the command writes to stderr. The
# checks that load the package use it, since callers see a warning node prints while loading it.
run_without_stderr() {
  local check=$1
  shift
  local status=0
  "$@" > "$log" 2> "$scratch/stderr" || status=$?
  cat "$scratch/stderr" >> "$log"
  if [ "$status" -ne 0 ]; then
    fail "$check"
  fi
  if [ -s "$scratch/stderr" ]; then
    fail "$check: wrote to stderr"
  fi
}

# release.yml publishes with npm from the package directory, so the tarball is npm's.
cd "$package_dir"
run 'npm pack' npm pack --pack-destination "$scratch"
tarball=$(echo "$scratch"/*.tgz)
echo "check-package: packed $(basename "$tarball")"

run 'tarball contents' tar -tzf "$tarball" \
  package/package.json package/README.md package/CHANGELOG.md package/lib/index.js
tar -tzf "$tarball" > "$scratch/files"
: > "$log"
while read -r path; do
  case $path in
    */src/* | *__mocks__* | *.test.* | *.map) echo "$path" >> "$log" ;;
  esac
done < "$scratch/files"
if [ -s "$log" ]; then
  fail 'tarball contents: files callers do not need'
fi
echo 'check-package: the tarball holds lib/ and no sources, tests, mocks or source maps'

run 'publint' publint run --pack npm --strict "$package_dir"
echo 'check-package: publint --strict found no problems'

# attw lists the wildcard keys without checking them, so it gets deep paths that go through them.
run 'attw' attw "$tarball" \
  --include-entrypoints ./lib/odis/query ./lib/odis/query.js ./lib/odis/identifier-hash
echo 'check-package: attw found no problems'

mkdir "$scratch/consumer"
cd "$scratch/consumer"
run 'npm init' npm init -y
# The repo's 3-day age gate, and no dependency install scripts: the checks below load this code.
# There is no lockfile here: a dependency release older than 3 days can turn this check red, as it is what callers install.
run 'npm install' npm install --no-audit --no-fund --ignore-scripts --before "$(node -p 'new Date(Date.now() - 3 * 864e5).toISOString()')" "$tarball"
echo 'check-package: installed the tarball in a scratch project'

# One export that each entry point must have.
cat > expected-exports.cjs <<'EOF'
module.exports = {
  '@celo/identity': ['getServiceContext', 'OdisUtils', 'isSignMessageResponse'],
  '@celo/identity/lib': ['OdisUtils'],
  '@celo/identity/lib/odis': ['OdisUtils'],
  '@celo/identity/lib/odis/protocol': ['KEY_VERSION_HEADER'],
  '@celo/identity/lib/odis/query': ['getServiceContext'],
  '@celo/identity/lib/odis/query.js': ['getServiceContext'],
  '@celo/identity/lib/odis/identifier': ['getObfuscatedIdentifier'],
  '@celo/identity/lib/odis/identifier-hash': ['getIdentifierHash'],
  '@celo/identity/lib/odis/quota': ['getPnpQuotaStatus'],
  '@celo/identity/lib/odis/bls-blinding-client': ['WasmBlsBlindingClient'],
  '@celo/identity/package.json': ['version'],
}
EOF

cat > require.cjs <<'EOF'
const assert = require('node:assert/strict')
const expectedExports = require('./expected-exports.cjs')

for (const [path, names] of Object.entries(expectedExports)) {
  const entryPoint = require(path)
  for (const name of names) {
    assert.notEqual(entryPoint[name], undefined, `require('${path}') has no ${name}`)
  }
}
assert.throws(
  () => require('@celo/identity/src/index'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' },
  "require('@celo/identity/src/index') is not refused",
)
EOF
run_without_stderr 'require' node require.cjs
echo 'check-package: require() loads every entry point and refuses src/'

# The static import fails to link if Node does not see these names in the CommonJS root.
cat > import.mjs <<'EOF'
import { OdisUtils, getServiceContext, isSignMessageResponse } from '@celo/identity'
import assert from 'node:assert/strict'
import expectedExports from './expected-exports.cjs'

for (const [path, names] of Object.entries(expectedExports)) {
  const entryPoint = path.endsWith('.json')
    ? (await import(path, { with: { type: 'json' } })).default
    : await import(path)
  for (const name of names) {
    assert.notEqual(entryPoint[name], undefined, `import('${path}') has no ${name}`)
  }
}
await assert.rejects(
  import('@celo/identity/src/index'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' },
  "import('@celo/identity/src/index') is not refused",
)
EOF
run_without_stderr 'import' node import.mjs
echo 'check-package: import() loads every entry point and refuses src/'

# No lib, so the default library (DOM included) supplies AbortSignal and fetch; no @types/node.
cat > tsconfig.json <<'EOF'
{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "target": "es2022",
    "skipLibCheck": false,
    "types": []
  },
  "files": ["consumer.ts"]
}
EOF
cat > consumer.ts <<'EOF'
import {
  getServiceContext,
  type AuthSigner,
  type IdentifierHashDetails,
  type PnpClientQuotaStatus,
} from '@celo/identity'
import { getIdentifierHash } from '@celo/identity/lib/odis/identifier-hash'
import { queryOdis } from '@celo/identity/lib/odis/query.js'

export const values = [getServiceContext, getIdentifierHash, queryOdis]
export type Types = [AuthSigner, IdentifierHashDetails, PnpClientQuotaStatus]
EOF
run 'tsc --module node20' node "$tsc" -p tsconfig.json --module node20
run 'tsc --module preserve' node "$tsc" -p tsconfig.json --module preserve --moduleResolution bundler
echo 'check-package: TypeScript compiles a consumer under --module node20 and --module preserve'

echo 'check-package: OK'
