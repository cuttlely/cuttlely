import assert from 'node:assert/strict'
import { test } from 'node:test'
import { components } from '../lib/project/components.js'
import { validateSecrets } from '../lib/project/safety.js'

test('the offline palette separates harness design from chatflow references', () => {
    const chat = components('CHATFLOW').map((spec) => spec.name)
    const team = components('HARNESS').map((spec) => spec.name)
    assert.ok(chat.length > 180 && team.length > 100)
    assert.ok(chat.includes('harness') && !team.includes('harness'))
    for (const name of ['harnessChief', 'harnessSpecialist']) assert.ok(team.includes(name) && !chat.includes(name))
    for (const name of ['chatOpenAI', 'chatOllama', 'pinecone', 'calculator']) assert.ok(chat.includes(name) && team.includes(name))
    for (const name of ['startAgentflow', 'etlFileSource', 'openAI', 'agentMemory']) assert.ok(!chat.includes(name) && !team.includes(name))
    assert.deepEqual(components('DASHFLOW'), [])
})

test('each node has Studio handles, type metadata and no bound credentials', () => {
    for (const kind of ['CHATFLOW', 'HARNESS']) {
        const entries = components(kind)
        assert.equal(new Set(entries.map((spec) => spec.name)).size, entries.length)
        for (const spec of entries) {
            const { id, data } = spec.example
            assert.ok(spec.name && spec.label && spec.description && spec.type && spec.category && spec.version)
            assert.equal(id, spec.name + '_0')
            assert.equal(data.id, id)
            assert.equal(data.name, spec.name)
            assert.equal(data.version, spec.version)
            assert.equal(data.credential ?? '', '')
            assert.equal(data.filePath, undefined)
            assert.deepEqual(validateSecrets(spec.example), [], spec.name)
            const ports = [...data.inputAnchors, ...spec.outputs]
            assert.equal(new Set(ports.map((p) => p.id)).size, ports.length, spec.name)
            for (const input of [...data.inputParams, ...data.inputAnchors]) {
                assert.equal(input.id, id + '-input-' + input.name + '-' + input.type)
                if (['credential', 'password'].includes(input.type)) assert.equal(data.inputs[input.name] ?? '', '')
            }
            for (const output of spec.outputs) {
                assert.ok(output.name && output.type, spec.name)
                assert.ok(output.id.startsWith(id + '-output-' + output.name + '-'))
            }
        }
    }
})

test('catalog examples retain typed connections, multi-output choices and independent defaults', () => {
    const team = components('HARNESS')
    const model = team.find((spec) => spec.name === 'chatOpenAI')
    assert.deepEqual(model.credential.credentialNames, ['openAIApi'])
    assert.ok(model.outputs[0].type.split(' | ').includes('BaseChatModel'))
    const chief = team.find((spec) => spec.name === 'harnessChief')
    assert.equal(chief.inputs.find((input) => input.name === 'chatModel').type, 'BaseChatModel')
    assert.equal(chief.example.data.inputs.executionMode, 'router')
    const store = team.find((spec) => spec.name === 'pinecone')
    assert.equal(store.nodePack, '@cuttlely/node-pack-vector-stores')
    assert.ok(store.outputs.some((output) => output.name === 'retriever'))
    assert.equal(store.example.data.outputs.output, store.outputs[0].name)
    model.example.data.inputs.modelName = 'custom'
    assert.notEqual(components('CHATFLOW').find((spec) => spec.name === model.name).example.data.inputs.modelName, 'custom')
})

test('Postgres uses Studio defaults for the selected canvas only', () => {
    const postgres = (kind) => components(kind).find((spec) => spec.name === 'postgreSQLMCP').example.data.inputs
    assert.equal(postgres('HARNESS').allowDashflowDatasets, false)
    assert.equal(postgres('CHATFLOW').allowDashflowDatasets, false)
    assert.deepEqual(JSON.parse(postgres('CHATFLOW').mcpActions), ['query'])
})
