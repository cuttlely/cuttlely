#!/usr/bin/env bash
# Run from the repo root on a clean runner, including Git Bash on Windows.
set -euo pipefail
unset CUTTLELY_API_KEY CUTTLELY_URL
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
version=$(node -p "require('./packages/cli/package.json').version")
(cd packages/cli && npm pack --ignore-scripts --pack-destination "$work")
cd "$work"
printf '{"private":true}\n' > package.json
npm install --offline --ignore-scripts --no-audit --no-fund --no-save "./cuttlely-$version.tgz"
cli=./node_modules/.bin/cuttlely
test "$("$cli" --version | tr -d '\r')" = "$version"
"$cli" agent-guide --out AGENTS.md
cmp AGENTS.md node_modules/cuttlely/AGENTS.md
"$cli" capabilities --output json > commands.json
"$cli" flow init --kind AGENTFLOW --out 'Support desk.json'
"$cli" flow validate 'Support desk.json' --output json > validation.json
node - <<'NODE'
const assert = require('node:assert/strict')
const { readdirSync } = require('node:fs')
const allowed = ['AGENTS.md', 'LICENSE', 'README.md', 'bin', 'lib', 'package.json']
assert.deepEqual(readdirSync('node_modules/cuttlely').sort(), allowed)
const commands = require('./commands.json').data.commands.map(({name}) => name)
for (const name of ['flow import', 'flow apply', 'test', 'deploy', 'run']) assert.ok(commands.includes(name), name)
assert.equal(require('./validation.json').ok, true)
assert.equal(require('./Support desk.json').nodes.length, 2)
NODE
