// Run with Node 24 after building components. Keep Studio and Native imports
// outside the standalone CLI. No source connections, model calls or saved state.
import { readFileSync } from 'node:fs'
import { components } from '../packages/cli/lib/project/components.js'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { starter } from '../packages/cli/lib/project/starter.js'
import * as chat from '../packages/cli/lib/project/chatflow.js'
import * as team from '../packages/cli/lib/project/harness.js'
import * as dashboard from '../packages/cli/lib/project/dashflow.js'
import { rosterFromFlow } from '../packages/harness/sync-from-flow.mjs'
import { assertRosterLimits } from '../packages/harness/store.mjs'
import { nativeCompatibilityGaps } from '../packages/harness/runtime/native-prime.mjs'
import {
    bindLayoutTemplate,
    layoutTemplate,
    catalog,
    validateDefinition,
    validateBindings,
    materialize
} from '../packages/harness/dashflows.mjs'

const require = createRequire(import.meta.url)
const server = createRequire(new URL('../packages/server/package.json', import.meta.url))
server('ts-node').register({
    skipProject: true,
    transpileOnly: true,
    compilerOptions: { module: 'CommonJS', target: 'ES2020', esModuleInterop: true, allowJs: true }
})
const { classicAsPlan, classicCanvas, plugProblems } = require('../packages/server/src/services/builder/classic.ts')
const { realParts } = require('../packages/server/src/services/builder/testRealParts.ts')
const { parseDashboard, portableBindings, portableDefinition } = require('../packages/ui/src/views/dashflows/dashboardTransfer.js')

test('the three offline starters satisfy their generated JSON Schema contracts', () => {
    const Ajv = server('ajv/dist/2020')
    const ajv = new Ajv({ strict: true })
    for (const project of [chat, team, dashboard]) {
        const accepts = ajv.compile(project.schema)
        assert.ok(accepts(project.template), JSON.stringify(accepts.errors))
        assert.deepEqual(project.validate(project.template), [])
        if (project === dashboard) {
            assert.ok(accepts(project.definition))
            assert.ok(accepts(project.template.template))
            for (const { example } of project.catalog) assert.ok(accepts({ ...project.definition, cards: [example] }))
        }
    }
})

test('Studio rebuilds the Chatflow starter with the same native parts and model, memory and prompt connections', () => {
    const plan = classicAsPlan(chat.template)
    const ctx = { componentNodes: realParts(plan.nodes.map((n) => n.name)), credentials: [], credentialLabels: {} }
    assert.deepEqual(plugProblems(plan, ctx), [])
    assert.deepEqual(
        plan.edges.map((e) => e.input),
        ['model', 'memory', 'chatPromptTemplate']
    )
    // The plan extractor compacts long text for prompts. Replay authored
    // settings verbatim and let the builder supply defaults and wire values.
    for (const node of plan.nodes) {
        const { inputs } = chat.template.nodes.find((n) => n.id === node.id).data
        if (node.name === 'chatOllama') node.inputs = { modelName: inputs.modelName, temperature: inputs.temperature }
        if (node.name === 'chatPromptTemplate')
            node.inputs = { systemMessagePrompt: inputs.systemMessagePrompt, humanMessagePrompt: inputs.humanMessagePrompt }
    }
    const { nodes, edges } = classicCanvas(plan, ctx)
    assert.deepEqual(JSON.parse(JSON.stringify(edges)), chat.template.edges)
    assert.deepEqual(
        JSON.parse(JSON.stringify(nodes.map((n) => n.data))),
        chat.template.nodes.map((n) => n.data)
    )
})

const compile = (canvas) =>
    rosterFromFlow({ name: 'review', workspaceId: 'demo', flowData: JSON.stringify(canvas) }, { inheritSavedFields: false })

test('catalog starters keep the approved model and minimum necessary connections', async () => {
    for (const [kind, project] of [
        ['HARNESS', team],
        ['CHATFLOW', chat]
    ]) {
        const example = structuredClone(project.template.nodes.find((n) => n.data.name === 'chatOllama'))
        example.data.approvedProfile = example.id
        const data = { kind, nodes: [{ name: example.data.name, example }], sources: [] }
        const design = await starter(kind, project, { catalog: 'choices', profile: example.id }, async () => ({
            ok: true,
            command: 'project catalog',
            data
        }))
        assert.deepEqual(project.validate(design), [])
        assert.equal(design.nodes.find((n) => n.data.name === 'chatOllama').data.approvedProfile, example.id)
        if (kind === 'HARNESS') {
            const roster = compile(design)
            assertRosterLimits(roster)
            assert.equal(roster.chief.model.nodeName, 'chatOllama')
            assert.deepEqual(
                roster.specialists.map((r) => [r.name, r.modules.length]),
                [['brief', 0]]
            )
        } else {
            const plan = classicAsPlan(design)
            assert.deepEqual(
                plugProblems(plan, { componentNodes: realParts(plan.nodes.map((n) => n.name)), credentials: [], credentialLabels: {} }),
                []
            )
        }
    }
})

test('Native compiles the Harness roster and keeps specialist tool bindings separate', () => {
    const roster = compile(team.template)
    assertRosterLimits(roster)
    assert.equal(roster.chief.defaultSpecialist, 'brief')
    assert.equal(roster.chief.model.nodeName, 'chatOllama')
    assert.equal(roster.chief.model.inputs.temperature, 0)
    assert.equal(roster.chief.model.credential, undefined)
    assert.deepEqual(
        roster.specialists.map((role) => role.name),
        ['metrics', 'brief']
    )
    assert.deepEqual(
        roster.specialists.map((role) => role.modules.map((binding) => binding.nodeName)),
        [['calculator'], []]
    )
    assert.deepEqual(nativeCompatibilityGaps(roster, { exportOnly: true }), [])
    const canvas = structuredClone(team.template)
    const clock = structuredClone(team.catalog.find((item) => item.name === 'currentDateTime').example)
    canvas.nodes.push(clock)
    const role = canvas.nodes.filter((n) => n.data.name === 'harnessSpecialist')[1]
    team.connection(canvas, clock.id, role.id, 'attached')
    assert.deepEqual(
        compile(canvas).specialists.map((r) => r.modules.map((m) => m.nodeName)),
        [['calculator'], ['currentDateTime']]
    )
})

test('Harness model overrides, fallbacks and specialist playbooks survive native compilation', () => {
    const canvas = structuredClone(team.template)
    const chief = canvas.nodes.find((n) => n.data.name === 'harnessChief')
    const role = canvas.nodes.find((n) => n.data.name === 'harnessSpecialist')
    const model = team.catalog.find((item) => item.name === 'chatOllama').example
    const second = JSON.parse(JSON.stringify(model).replaceAll(model.id, 'chatOllama_1'))
    second.data.inputs.temperature = 0.25
    canvas.nodes.push(second)
    chief.data.inputs.executionMode = 'agent'
    role.data.inputs.playbooks = [{ name: 'metric-rules', description: 'Growth calculations', content: 'Use year-over-year changes.' }]
    team.connection(canvas, second.id, role.id, 'chatModel')
    team.connection(canvas, second.id, chief.id, 'fallbackModel')
    assert.deepEqual(team.validate(canvas), [])
    const roster = compile(canvas)
    assert.equal(roster.chief.mode, 'agent')
    assert.equal(roster.chief.fallbackModel.nodeId, second.id)
    assert.equal(roster.specialists[0].model.inputs.temperature, 0.25)
    assert.equal(roster.specialists[0].playbooks[0].name, 'metric-rules')
})

const rows = {
    totals: [{ revenue: 450 }],
    monthly: [
        { month_start: '2026-01-01', revenue: 100 },
        { month_start: '2026-02-01', revenue: 150 },
        { month_start: '2026-03-01', revenue: 200 }
    ],
    regions: [
        { region: 'East', segment: 'Direct', orders: 3, revenue: 250 },
        { region: 'West', segment: 'Partner', orders: 2, revenue: 200 }
    ]
}
const pins = Object.entries(rows).map(([id, values]) => ({
    id,
    name: 'pq_demo_' + id,
    version: 1,
    sql: 'SELECT ' + Object.keys(values[0]).join(', ') + ' FROM demo_' + id + ' WHERE quarter_start = :quarter_start LIMIT 100',
    params: [{ name: 'quarter_start', type: 'date', required: true }],
    testedStamp: 'synthetic',
    testedColumns: Object.entries(values[0]).map(([name, value]) => ({
        name,
        type: typeof value === 'number' ? 'numeric' : name === 'month_start' ? 'date' : 'text'
    }))
}))
const record = {
    name: 'sample-sales',
    specialists: [{ name: 'sample-analyst', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: pins } }] }]
}

test('Dashflow import, source binding and layout export round-trip all three native forms', async () => {
    const { template, harness, bindings } = parseDashboard(JSON.stringify(dashboard.template))
    assert.equal(harness, record.name)
    const sources = catalog(record)
    assert.equal(sources.length, 3)
    const bound = validateDefinition(bindLayoutTemplate(template, harness, bindings, sources))
    assert.deepEqual(bound, dashboard.definition)
    assert.deepEqual(parseDashboard(JSON.stringify(bound)), bound)
    assert.deepEqual(portableDefinition(bound), bound)
    assert.deepEqual(portableBindings(bound), dashboard.template)
    assert.deepEqual(dashboard.boundTemplate(bound), dashboard.template)
    assert.deepEqual(layoutTemplate(bound), dashboard.layoutTemplate(bound))
    assert.deepEqual(validateBindings(bound, sources), [])
    for (const patch of [
        { visibility: 'team' },
        { intervalSeconds: 604800 },
        { harness: 'upload:private' },
        { audience: { field: 'region', readers: [{ userId: 'reader', values: ['East'] }] } },
        { cards: [{ ...bound.cards[0], review: { resolved: false, messages: ['Private note'] } }] }
    ]) {
        const restricted = { ...bound, ...patch }
        assert.ok(dashboard.validate(restricted).length)
        assert.throws(() => parseDashboard(JSON.stringify(restricted)))
    }
    const read = async (item) => {
        const pin = pins.find((p) => p.name === item.name)
        return { rows: rows[pin.id], truncated: false, pinned: { id: pin.id, name: pin.name, version: pin.version, hash: item.hash } }
    }
    const regions = sources.find((item) => item.name === 'pq_demo_regions')
    const source = {
        harness,
        key: regions.key,
        hash: regions.hash,
        name: regions.name,
        columns: pins[2].testedColumns,
        params: pins[2].params
    }
    const choices = { ok: true, command: 'project catalog', data: { kind: 'DASHFLOW', nodes: [], sources: [source] } }
    const selected = { params: { quarter_start: '2026-01-01' }, scope: '2026 Q1', columns: ['region', 'revenue'] }
    const design = await starter(
        'DASHFLOW',
        dashboard,
        { catalog: 'catalog', with: 'settings', harness, source: source.key },
        async (file) => (file === 'catalog' ? choices : selected)
    )
    const initial = validateDefinition(parseDashboard(JSON.stringify(design)))
    assert.deepEqual(validateBindings(initial, sources), [])
    assert.equal((await materialize(initial, record, read)).cards[0].rows.length, 2)
    const snapshot = await materialize(bound, record, read)
    assert.deepEqual(
        snapshot.cards.map((c) => c.rows.length),
        [1, 3, 2, 2]
    )
    assert.equal(snapshot.cards[0].rows[0].revenue, 450)
    for (const { example } of dashboard.catalog) {
        const value = { ...bound, cards: [example] }
        assert.deepEqual(dashboard.validate(value), [])
        const checked = validateDefinition(parseDashboard(JSON.stringify(value)))
        assert.deepEqual(validateBindings(checked, sources), [])
        assert.equal((await materialize(checked, record, read)).cards.length, 1)
    }
})

test('the packaged catalog covers registered non-legacy components on these two canvases', () => {
    const { nodes } = JSON.parse(readFileSync(new URL('../packages/components/nodes/module-catalog.json', import.meta.url), 'utf8'))
    const other = new Set(['Agent Flows', 'Multi Agents', 'Sequential Agents'])
    const reserved = new Set([
        'etlFileSource',
        'etlRepoSource',
        'agentMemory',
        'sqliteAgentMemory',
        'postgresAgentMemory',
        'mySQLAgentMemory'
    ])
    const expected = nodes.filter(
        (entry) => ['core', 'supported'].includes(entry.tier) && !other.has(entry.category) && !reserved.has(entry.name)
    )
    const catalog = new Map([...components('CHATFLOW'), ...components('HARNESS')].map((spec) => [spec.name, spec]))
    assert.equal(catalog.size, expected.length)
    for (const { name, label, category, credential } of expected) {
        const spec = catalog.get(name)
        assert.equal(spec?.label, label, name)
        assert.equal(spec.category, category)
        assert.equal(Boolean(spec.credential?.credentialNames?.length), Boolean(credential), name)
    }
    // These are different load and tool nodes, even though they differ only by case.
    assert.notEqual(catalog.get('searchAPI').category, catalog.get('searchApi').category)
    assert.notEqual(catalog.get('serpAPI').category, catalog.get('serpApi').category)
})
