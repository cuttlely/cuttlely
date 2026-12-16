import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { catalog, connection, schema, template, validate, validateClassic } from '../lib/project/chatflow.js'
import { components } from '../lib/project/components.js'
import { validateSecrets } from '../lib/project/safety.js'

const sample = (name) => JSON.parse(readFileSync(new URL('../../server/marketplaces/chatflows/' + name + '.json', import.meta.url), 'utf8'))
const byName = (canvas, name) => canvas.nodes.find((n) => n.data.name === name)
const clone = () => structuredClone(template)

test('native Chatflow template and connected example nodes are portable and reconstruct exactly', () => {
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
    assert.deepEqual(validateSecrets(template), [])
    assert.deepEqual(validate(template), [])
    const value = clone()
    assert.deepEqual(
        catalog.map((item) => item.example),
        value.nodes
    )
    value.edges = []
    const chain = byName(value, 'conversationChain')
    for (const plug of ['model', 'memory', 'chatPromptTemplate']) chain.data.inputs[plug] = ''
    for (const source of ['chatOllama', 'bufferMemory', 'chatPromptTemplate']) connection(value, byName(value, source).id, chain.id)
    assert.deepEqual(value, template)
})

test('Studio exports with sticky notes, retrieval, list plugs and selected outputs retain their native wire format', () => {
    for (const name of ['Tool Agent', 'Conversation Chain', 'Prompt Chaining', 'Multiple Documents QnA', 'LLM Chain', 'Local QnA']) {
        const value = sample(name)
        assert.deepEqual(validate(value), [], name)
    }
    const value = sample('Tool Agent')
    const agent = byName(value, 'toolAgent')
    const before = structuredClone(agent.data.inputs.tools)
    value.edges = value.edges.filter((e) => e.target !== agent.id || !e.targetHandle.includes('-input-tools-'))
    agent.data.inputs.tools = ''
    for (const ref of before) connection(value, ref.slice(2, -'.data.instance}}'.length), agent.id, 'tools')
    assert.deepEqual(agent.data.inputs.tools, before)
    assert.deepEqual(validate(value), [])
    assert.throws(() => connection(value, byName(value, 'calculator').id, agent.id, 'tools'))
})

test('all packaged Chatflow cards have usable pin metadata even with repeated conditional settings', () => {
    for (const item of components('CHATFLOW')) {
        const issues = validateClassic({ nodes: [item.example], edges: [] })
        assert.deepEqual(
            issues.filter((issue) => !issue.path.includes('.data.inputs.')),
            [],
            item.name
        )
    }
})

test('reject dangling, conflicting and mistyped wires or invalid endings with actionable paths', () => {
    for (const [change, path] of [
        [(v) => v.edges.pop(), /inputs.chatPromptTemplate/],
        [(v) => (v.nodes[0].data.outputAnchors[0].type = 'Tool'), /outputAnchors/],
        [(v) => (v.edges[0].sourceHandle = 'wrong'), /edges\[0\].sourceHandle/],
        [(v) => (v.edges[0].targetHandle = v.edges[1].targetHandle), /edges\[0\].targetHandle/],
        [(v) => v.edges.push({ ...v.edges[0], id: 'second' }), /edges\[3\]/],
        [(v) => (byName(v, 'conversationChain').data.inputs.model = ['{{chatOllama_0.data.instance}}']), /inputs.model/],
        [(v) => (byName(v, 'chatOllama').data.inputs.modelName = ''), /inputs.modelName/],
        [(v) => (byName(v, 'conversationChain').data.category = 'Chat Models'), /^nodes$/],
        [(v) => (v.nodes[0].data.inputAnchors = [null]), /inputAnchors/],
        [(v) => (v.nodes[0].data.id = 'other'), /data.id/]
    ]) {
        const v = clone()
        change(v)
        assert.ok(
            validate(v).some((issue) => path.test(issue.path)),
            String(path)
        )
    }
    for (const value of [null, {}, { nodes: [null], edges: [null] }]) assert.ok(validate(value).length)
})

test('variable settings keep their JSON mapping and require the selected source output', () => {
    const v = sample('Prompt Chaining')
    const source = byName(v, 'llmChain')
    const e = v.edges.find((e) => e.source === source.id)
    const target = v.nodes.find((n) => n.id === e.target)
    v.edges.splice(v.edges.indexOf(e), 1)
    assert.ok(validate(v).some((issue) => issue.path.endsWith('inputs.promptValues')))
    const values = target.data.inputs.promptValues
    connection(v, source.id, target.id, 'promptValues')
    assert.equal(target.data.inputs.promptValues, values)
    assert.deepEqual(validate(v), [])
    source.data.outputs.output = 'llmChain'
    assert.ok(validate(v).some((issue) => issue.path.endsWith('sourceHandle')))
})

test('wiring never overwrites another input or guesses between ambiguous compatible plugs', () => {
    const value = clone()
    const chain = byName(value, 'conversationChain')
    const model = byName(value, 'chatOllama')
    const primary = chain.data.inputAnchors.find((a) => a.name === 'model')
    chain.data.inputAnchors.push({ ...primary, name: 'other', id: primary.id.replace('-model-', '-other-') })
    const before = structuredClone(value)
    for (const input of ['model', undefined, 'memory', '__proto__', 'unknown'])
        assert.throws(() => connection(value, model.id, chain.id, input))
    assert.deepEqual(value, before)
})

test('resource bindings must match their Studio credential declaration and each other', () => {
    const value = clone()
    const { data } = byName(value, 'chatOllama')
    data.credential = { $credential: { name: 'local endpoint', credentialName: 'ollamaApi' } }
    data.inputs.FLOWISE_CREDENTIAL_ID = structuredClone(data.credential)
    assert.deepEqual(validate(value), [])
    data.inputs.FLOWISE_CREDENTIAL_ID.$credential.name = 'another endpoint'
    assert.ok(validate(value).some((issue) => issue.path.endsWith('FLOWISE_CREDENTIAL_ID')))
    data.credential.$credential.credentialName = 'otherApi'
    assert.ok(validate(value).some((issue) => issue.path.endsWith('credential')))
})

test('reject duplicate Studio IDs before ambiguous wires can be resolved', () => {
    const value = clone()
    value.nodes.push(structuredClone(value.nodes[0]))
    value.edges[1].id = value.edges[0].id
    const paths = validateClassic(value).map((i) => i.path)
    assert.ok(paths.includes('nodes[4].id'))
    assert.ok(paths.includes('edges[1].id'))
})

test('Agentflow nodes and malformed endpoints return validation issues', () => {
    const agent = JSON.parse(readFileSync(new URL('../lib/templates/agentflow.json', import.meta.url), 'utf8'))
    assert.ok(validate(agent).some((i) => i.path === 'nodes[0]'))
    const mixed = clone()
    mixed.nodes[0].data.category = 'Agent Flows'
    assert.ok(validateClassic(mixed).some((i) => i.path.startsWith('nodes[0]')))
    for (const bad of [null, 3, '', true, [], {}, { toString: {} }]) {
        for (const change of [
            (v) => (v.edges[0] = bad),
            (v) => (v.edges[0].target = bad),
            (v) => (v.edges[0].sourceHandle = bad),
            (v) => (v.nodes[1].data.inputs = bad === null ? bad : [bad]),
            (v) => (v.nodes[1].data.outputAnchors = [{ name: bad, type: 'options', options: [bad] }]),
            (v) => (v.nodes[0].data.inputParams = [bad]),
            (v) => (v.edges[1].source = v.edges[1].target)
        ]) {
            const v = clone()
            change(v)
            const issues = validate(v)
            assert.ok(issues.length)
            for (const issue of issues) {
                assert.equal(typeof issue.path, 'string')
                assert.equal(typeof issue.message, 'string')
            }
        }
    }
})

test('a single approved Harness profile is a valid Chatflow without exposing the private Harness name', () => {
    const card = components('CHATFLOW').find((node) => node.name === 'harness').example
    card.data.approvedProfile = card.id
    const value = { nodes: [card], edges: [] }
    assert.equal(card.data.inputs.harnessName, '')
    assert.deepEqual(validateSecrets(value), [])
    assert.deepEqual(validate(value), [])
})
