// From a built checkout, run node scripts/cli-node-catalog.mjs [--check].
// Only the generated plain JSON ships with the CLI. Never load a server, call a
// component's init/run/loadMethods, or include host-specific credentials.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

process.env = {}
const require = createRequire(import.meta.url)
createRequire(new URL('../packages/server/package.json', import.meta.url))('ts-node').register({
    skipProject: true,
    transpileOnly: true,
    compilerOptions: { module: 'CommonJS', target: 'ES2020', esModuleInterop: true, allowJs: true }
})
const { estimateNodeSize } = require('../packages/ui/src/utils/tidyHarnessLayout.js')
const { initNode } = require('../packages/ui/src/utils/nodePlacement.js')
const { visibleInPalette } = require('../packages/ui/src/utils/nodePalette.js')
const { withNewNodeDefaults } = require('../packages/ui/src/utils/newNodeDefaults.js')
const { nodes } = require('../packages/components/nodes/module-catalog.json')
const destination = new URL('../packages/cli/lib/project/components.json', import.meta.url)

// Mirror the AddNodes.jsx palettes. Exclude legacy cards available only by exact search.
const harnessCategories = new Set([
    'Harness',
    'Chat Models',
    'Retrievers',
    'Tools',
    'Tools (MCP)',
    'Vector Stores',
    'Document Loaders',
    'Embeddings',
    'Text Splitters'
])
const excluded = new Set(['etlFileSource', 'etlRepoSource', 'agentMemory', 'sqliteAgentMemory', 'postgresAgentMemory', 'mySQLAgentMemory'])
const names = new Set()
const rows = []
for (const entry of nodes) {
    if (entry.tier === 'hidden' || entry.tier === 'legacy' || excluded.has(entry.name)) continue
    if (['Agent Flows', 'Multi Agents', 'Sequential Agents'].includes(entry.category)) continue
    const { nodeClass: NodeClass } = require('../' + entry.file)
    const node = new NodeClass()
    assert.equal(node.name, entry.name)
    assert.equal(node.category, entry.category)
    if (!visibleInPalette(node, '')) continue
    assert.ok(!names.has(node.name), 'Duplicate component name: ' + node.name)
    names.add(node.name)
    const kinds = []
    if (node.category !== 'Harness' || node.name === 'harness') kinds.push('CHATFLOW')
    if (harnessCategories.has(node.category) && node.name !== 'harness') kinds.push('HARNESS')
    // Use Studio's own placement logic for default values, option visibility and handle IDs.
    const { name, label, category, description, version, type, baseClasses, inputs, outputs, credential, hideOutput } = node
    const definition = { name, label, category, description, version, type, baseClasses, inputs, outputs, credential, hideOutput }
    const pack = entry.file.split('/')[1]
    if (pack !== 'components') definition.nodePack = require('../packages/' + pack + '/package.json').name
    const placed = initNode(JSON.parse(JSON.stringify(definition)), name + '_0')
    const data = withNewNodeDefaults(placed)
    const harness = withNewNodeDefaults(placed, true)
    const harnessInputs = JSON.stringify(data.inputs) === JSON.stringify(harness.inputs) ? undefined : harness.inputs
    for (const field of data.inputParams) {
        if (['password', 'credential'].includes(field.type)) assert.ok(!field.default && !data.inputs[field.name], name)
    }
    rows.push(JSON.stringify({ kinds, data, harnessInputs, size: estimateNodeSize(data) }))
}
const json = '[\n' + rows.join(',\n') + '\n]\n'
if (process.argv.includes('--check')) {
    assert.ok(readFileSync(destination, 'utf8') === json, 'Refresh the catalog with node scripts/cli-node-catalog.mjs')
} else {
    writeFileSync(destination, json)
}
// Some provider SDKs leave timers running after their classes have loaded.
process.exit(0)
