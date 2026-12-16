#!/usr/bin/env bash
# Run from the repo root on a clean runner, including Git Bash on Windows.
set -euo pipefail
unset CUTTLELY_API_KEY CUTTLELY_URL
export npm_config_update_notifier=false
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
version=$(node -p "require('./packages/cli/package.json').version")
(cd packages/cli && npm pack --offline --cache "$work/cache" --ignore-scripts --pack-destination "$work")
cd "$work"
printf '{"private":true}\n' > package.json
npm install --offline --cache "$work/cache" --ignore-scripts --no-audit --no-fund --no-save "./cuttlely-$version.tgz"
cli=./node_modules/.bin/cuttlely
test "$("$cli" --version | tr -d '\r')" = "$version"
"$cli" agent-guide --out AGENTS.md
cmp AGENTS.md node_modules/cuttlely/AGENTS.md
"$cli" capabilities --output json > commands.json
"$cli" flow init --kind AGENTFLOW --out 'Support desk.json'
"$cli" flow validate 'Support desk.json' --output json > validation.json
"$cli" project setup --out 'Example project'
for kind in chatflow harness dashflow; do
    grep -Fq "schemas/$kind.schema.json" "Example project/AGENTS.md"
    "$cli" project validate "Example project/examples/$kind.json" --output json > "$kind.check.json"
    "$cli" project schema --kind "$kind" --out "$kind.schema.json"
done
"$cli" project nodes --kind HARNESS --name chatOpenAI --output json > model.json
"$cli" project nodes --kind HARNESS --name chatOpenAI --out model-node.json
"$cli" project add 'Example project/examples/harness.json' --node currentDateTime --id currentDateTime_0 \
    --to harnessSpecialist_1 --port attached --out timed.json
"$cli" project validate timed.json --output json > timed.check.json
node - <<'NODE'
const assert = require('node:assert/strict')
const { readdirSync } = require('node:fs')
const allowed = ['AGENTS.md', 'LICENSE', 'README.md', 'bin', 'lib', 'package.json', 'schemas']
assert.deepEqual(readdirSync('node_modules/cuttlely').sort(), allowed)
const commands = require('./commands.json').data.commands.map(({name}) => name)
for (const name of ['flow import', 'flow apply', 'test', 'deploy', 'run', 'project setup', 'project nodes', 'project validate', 'project schema']) assert.ok(commands.includes(name), name)
assert.equal(require('./validation.json').ok, true)
assert.equal(require('./Support desk.json').nodes.length, 2)
const model = require('./model.json').data
assert.equal(model.example.data.name, 'chatOpenAI')
assert.equal(model.example.data.credential, undefined)
assert.equal(require('./model-node.json').data.credential, '')
assert.deepEqual(model.credentialTypes, ['openAIApi'])
const team = require('./timed.json')
assert.equal(require('./timed.check.json').data.kind, 'HARNESS')
assert.ok(team.edges.some(edge => edge.source === 'currentDateTime_0' && edge.target === 'harnessSpecialist_1'))
const specialist = team.nodes.find(node => node.id === 'harnessSpecialist_1')
assert.ok(specialist.data.inputs.attached.includes('{{currentDateTime_0.data.instance}}'))
for (const kind of ['chatflow', 'harness', 'dashflow']) {
    const schema = require('./node_modules/cuttlely/schemas/' + kind + '.schema.json')
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
    assert.deepEqual(require('./Example project/schemas/' + kind + '.schema.json'), schema)
    assert.deepEqual(require('./' + kind + '.schema.json'), schema)
    assert.equal(require('./' + kind + '.check.json').data.kind, kind.toUpperCase())
}
NODE
