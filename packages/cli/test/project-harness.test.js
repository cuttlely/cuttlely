import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog, connection, schema, template, validate } from '../lib/project/harness.js'
import { components } from '../lib/project/components.js'
import { validateSecrets } from '../lib/project/safety.js'

const card = (canvas, name, index = 0) => canvas.nodes.filter((node) => node.data.name === name)[index]
const issues = (mutate) => {
    const canvas = structuredClone(template)
    mutate(canvas)
    const errors = validate(canvas)
    assert(errors.length > 0)
    for (const { path, message } of errors) assert(path && message)
    return errors.map((issue) => issue.path)
}

test('the native Studio template provides a two-specialist team with a shared model and a scoped tool', () => {
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
    assert.deepEqual(validate(template), [])
    assert.deepEqual(validateSecrets(template), [])
    const chief = card(template, 'harnessChief').data.inputs
    assert.equal(chief.defaultSpecialist, 'brief')
    assert.equal(chief.chatModel, '{{chatOllama_0.data.instance}}')
    assert.equal(card(template, 'chatOllama').data.inputs.temperature, 0)
    assert.deepEqual(chief.specialists, ['{{harnessSpecialist_0.data.instance}}', '{{harnessSpecialist_1.data.instance}}'])
    assert.deepEqual(card(template, 'harnessSpecialist').data.inputs.attached, ['{{calculator_0.data.instance}}'])
    assert.equal(card(template, 'harnessSpecialist', 1).data.inputs.attached, '')
})

test('catalog examples are unconnected Studio cards and wiring creates both the edge and input reference', () => {
    for (const item of catalog) {
        assert(item.label && item.description)
        assert(Array.isArray(item.inputs) && Array.isArray(item.outputs))
        assert.equal(item.name, item.example.data.name)
        assert.equal(item.example.id, item.example.data.id)
        assert(!JSON.stringify(item.example.data.inputs).includes('.data.instance}}'))
    }
    const canvas = structuredClone(template)
    const clock = structuredClone(catalog.find((item) => item.name === 'currentDateTime').example)
    canvas.nodes.push(clock)
    const role = card(canvas, 'harnessSpecialist', 1)
    connection(canvas, clock.id, role.id, 'attached')
    assert.deepEqual(role.data.inputs.attached, ['{{' + clock.id + '.data.instance}}'])
    assert.equal(canvas.edges.at(-1).sourceHandle, clock.data.outputAnchors[0].id)
    assert.equal(canvas.edges.at(-1).targetHandle, role.data.inputAnchors.find((anchor) => anchor.name === 'attached').id)
    assert.deepEqual(validate(canvas), [])
    const before = structuredClone(canvas)
    assert.throws(() => connection(canvas, clock.id, role.id, 'chatModel'))
    assert.throws(() => connection(canvas, clock.id, role.id, 'attached'))
    assert.deepEqual(canvas, before)
})

test('agent mode supports independent model settings, fallbacks and specialist playbooks', () => {
    const canvas = structuredClone(template)
    const prime = card(canvas, 'harnessChief')
    const role = card(canvas, 'harnessSpecialist')
    const model = structuredClone(catalog.find((item) => item.name === 'chatOllama').example)
    const second = JSON.parse(JSON.stringify(model).replaceAll(model.id, 'chatOllama_1'))
    second.data.inputs.temperature = 0.25
    canvas.nodes.push(second)
    prime.data.inputs.executionMode = 'agent'
    role.data.inputs.playbooks = [{ name: 'metric-rules', description: 'Growth calculations', content: 'Use year-over-year changes.' }]
    connection(canvas, second.id, role.id, 'chatModel')
    connection(canvas, second.id, prime.id, 'fallbackModel')
    assert.deepEqual(validate(canvas), [])
    assert.equal(prime.data.inputs.fallbackModel, '{{chatOllama_1.data.instance}}')
    assert.equal(role.data.inputs.chatModel, '{{chatOllama_1.data.instance}}')
    assert.equal(prime.data.inputs.chatModel, '{{chatOllama_0.data.instance}}')
})

test('rejects broken role wiring, missing primary model and invalid routing', () => {
    issues((flow) => flow.nodes.push(structuredClone(card(flow, 'harnessChief'))))
    issues((flow) => (flow.edges = flow.edges.filter((edge) => edge.source !== card(flow, 'chatOllama').id)))
    issues((flow) => (flow.edges = flow.edges.filter((edge) => edge.source !== card(flow, 'harnessSpecialist').id)))
    issues((flow) => (card(flow, 'harnessChief').data.inputs.executionMode = 'hybrid'))
    issues((flow) => (card(flow, 'harnessChief').data.inputs.defaultSpecialist = 'absent'))
    issues((flow) => (card(flow, 'harnessSpecialist').data.inputs.specialistName = 'brief'))
    issues((flow) => (card(flow, 'harnessSpecialist').data.inputs.specialistName = '1 role'))
    issues((flow) => (card(flow, 'chatOllama').data.inputs.modelName = ''))
    issues((flow) => (card(flow, 'chatOllama').data.inputs.temperature = 'warm'))
})

test('reports native specialist limits without printing author text', () => {
    for (const [key, value] of [
        ['routingSummary', 'x'.repeat(301)],
        ['evidenceBytes', 4095],
        ['playbooks', '[broken'],
        ['trustedOutputs', [{ pin: 'pq_test', hash: 'bad', mode: 'markdown' }]],
        ['trustedInterpretationPaths', ['rows.__proto__']],
        ['pinFirstRules', [{ id: 'bad id' }]]
    ]) {
        const paths = issues((flow) => (card(flow, 'harnessSpecialist').data.inputs[key] = value))
        assert(paths.some((path) => path.includes('.data.inputs.' + key)))
    }
})

test('overlapping references work for shared tools and a cycle is refused before mutation', () => {
    const canvas = structuredClone(template)
    const first = card(canvas, 'harnessSpecialist')
    const second = card(canvas, 'harnessSpecialist', 1)
    const tool = card(canvas, 'calculator')
    connection(canvas, tool.id, second.id, 'attached')
    assert.deepEqual(validate(canvas), [])
    assert.deepEqual(second.data.inputs.attached, first.data.inputs.attached)
    const before = structuredClone(canvas)
    assert.throws(() => connection(canvas, first.id, tool.id), /role/)
    assert.throws(() => connection(canvas, tool.id, tool.id), /loop/)
    assert.throws(() => connection(canvas, 'chatOllama_0', second.id), /chatModel/)
    assert.deepEqual(canvas, before)
})

test('other Studio tools can be wired with per-role limits on combined PostgreSQL analyst rules', () => {
    const canvas = structuredClone(template)
    const first = components('HARNESS').find((item) => item.name === 'postgreSQLMCP').example
    first.data.inputs.analystRules = 'a'.repeat(1000)
    const second = JSON.parse(JSON.stringify(first).replaceAll(first.id, 'postgreSQLMCP_1'))
    canvas.nodes.push(first, second)
    const role = card(canvas, 'harnessSpecialist')
    for (const tool of [first, second]) connection(canvas, tool.id, role.id, 'attached')
    assert.deepEqual(validate(canvas), [])
    second.data.inputs.analystRules = 'b'.repeat(1000)
    assert(validate(canvas).some(({ path }) => path.endsWith('.inputs.attached')))
    second.data.inputs.analystRules = 'b'.repeat(998)
    assert.deepEqual(validate(canvas), [])
})

test('validate declared model settings without reflecting invalid values', () => {
    const canvas = structuredClone(template)
    const second = components('HARNESS').find((item) => item.name === 'chatOpenAI').example
    canvas.nodes.push(second)
    connection(canvas, second.id, 'harnessSpecialist_0', 'chatModel')
    Object.assign(second.data.inputs, { maxTokens: '4096', reasoning: true, reasoningEffort: 'high', reasoningSummary: 'auto' })
    assert.deepEqual(validate(canvas), [])
    for (const key of ['maxTokens', 'reasoning', 'reasoningEffort']) {
        second.data.inputs[key] = 'not-a-real-value'
        const errors = validate(canvas)
        assert(errors.some(({ path }) => path.endsWith('.inputs.' + key)))
        assert(!JSON.stringify(errors).includes('not-a-real-value'))
    }
})

test('assets preset accepts the runtime default role name and rejects collisions', () => {
    const canvas = structuredClone(template)
    const first = card(canvas, 'harnessSpecialist')
    first.data.inputs.preset = 'assets'
    first.data.inputs.specialistName = ''
    assert.deepEqual(validate(canvas), [])
    card(canvas, 'harnessSpecialist', 1).data.inputs.specialistName = 'assets'
    assert(validate(canvas).some(({ path }) => path.endsWith('.inputs.specialistName')))
})
