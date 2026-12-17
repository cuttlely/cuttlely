import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { validateSecrets, mapCredentials } from '../lib/project/safety.js'

const model = { id: '054cf571-600c-43b6-9d62-3eff09bbf50a', name: 'Team model', credentialName: 'openAIApi' }
const tool = { ...model, id: '60ee79e2-df4b-45a3-ac93-5d153f682b84', credentialName: 'customApi' }
const mark = ({ name, credentialName }) => ({ $credential: { name, credentialName } })
const canary = 'exampleSensitiveValue'
const secret = ['sk', 'proj', canary].join('-')

function rejected(value, options) {
    const issues = validateSecrets(value, options)
    assert.ok(issues.length > 0)
    assert.ok(issues.every(({ path, message }) => path.startsWith('$') && message))
    assert.ok(!JSON.stringify(issues).includes(canary))
}

test('the shipped offline Studio component palette and project templates pass intact', () => {
    const load = (name) => JSON.parse(readFileSync(new URL('../lib/' + name + '.json', import.meta.url), 'utf8'))
    for (const kind of ['chatflow', 'agentflow', 'harness', 'dashflow'])
        assert.deepEqual(validateSecrets(load('templates/' + kind)), [], kind)
    for (const { data } of load('project/components')) assert.deepEqual(validateSecrets(data), [], data.name)
})

test('input specs are allowed, populated private fields and hidden defaults are rejected', () => {
    const inputParams = [
        { type: 'credential', name: 'credential', credentialNames: ['openAIApi'] },
        { type: 'password', name: 'apiKey', label: 'API key', default: '' },
        { type: 'password', name: 'opaque' },
        { type: 'file', name: 'documents' }
    ]
    const data = { inputs: { apiKey: '', opaque: '', maxTokens: 512 }, credential: mark(model), inputParams }
    assert.deepEqual(validateSecrets(data), [])
    for (const name of ['apiKey', 'opaque', 'documents']) rejected({ ...data, inputs: { [name]: canary } })
    for (const key of ['value', 'default', 'defaultValue']) rejected({ inputParams: [{ type: 'password', name: 'opaque', [key]: canary }] })
    rejected({ inputParams: [{ name: 'secret', type: 'string', default: canary }] })
    rejected({ inputParams: [{ name: 'headers', placeholder: JSON.stringify({ Authorization: 'Bearer ' + canary }) }] })
})

test('UUIDs require explicit opt-in and are never accepted as display names or serialized references', () => {
    const opts = { allowCredentialIds: true }
    for (const key of ['credential', 'FLOWISE_CREDENTIAL_ID']) {
        const node = (value) => ({ nodes: [{ data: { [key]: value } }] })
        rejected(node(model.id))
        assert.deepEqual(validateSecrets(node(model.id), opts), [])
        for (const value of [null, '', mark(model)]) assert.deepEqual(validateSecrets(node(value)), [])
        for (const value of [
            model.id + ' ',
            canary,
            42,
            [],
            {},
            secret,
            { $credential: model },
            { ...mark(model), extra: canary },
            ...[model.id, secret, ' ', 'untrimmed ', 'name\nwith line'].map((name) => mark({ ...model, name })),
            mark({ ...model, credentialName: 'API key' }),
            mark({ ...model, credentialName: secret })
        ])
            rejected(node(value), opts)
        rejected({ config: JSON.stringify(node(model.id)) }, opts)
    }
    rejected(mark(model))
    rejected({ credential: mark(model), inputs: { FLOWISE_CREDENTIAL_ID: mark(tool) } })
    rejected({ credential: model.id, FLOWISE_CREDENTIAL_ID: tool.id }, opts)
})

test('native nested model and tool bindings round-trip explicitly without mutating, promoting or dropping slots', () => {
    const flow = {
        nodes: [
            {
                data: {
                    credential: model.id,
                    inputs: {
                        FLOWISE_CREDENTIAL_ID: model.id,
                        tools: [{ credential: '', FLOWISE_CREDENTIAL_ID: tool.id }, { credential: null }]
                    }
                }
            }
        ],
        edges: []
    }
    const copy = structuredClone(flow)
    const refs = mapCredentials(flow, [model, tool])
    assert.deepEqual(flow, copy)
    assert.deepEqual(refs.nodes[0].data, {
        credential: mark(model),
        inputs: {
            FLOWISE_CREDENTIAL_ID: mark(model),
            tools: [{ credential: '', FLOWISE_CREDENTIAL_ID: mark(tool) }, { credential: null }]
        }
    })
    assert.deepEqual(validateSecrets(refs), [])
    assert.deepEqual(mapCredentials(refs, [tool, model], { direction: 'import' }), copy)
    assert.deepEqual(mapCredentials(refs, []), refs)
    assert.deepEqual(mapCredentials({ credential: mark(model) }, [{ ...model, id: tool.id }], { direction: 'import' }), {
        credential: tool.id
    })
})

test('ambiguous, malformed and incomplete mappings fail as a whole with fixed safe diagnostics', () => {
    const slots = [{ credential: model.id }, { FLOWISE_CREDENTIAL_ID: tool.id }]
    const refs = mapCredentials(slots, [model, tool])
    const invalid = (fn) =>
        assert.throws(fn, (err) => err.code === 'invalid_credentials' && !err.message.includes(canary) && !err.message.includes(model.id))
    for (const bindings of [
        undefined,
        null,
        {},
        [],
        [model],
        [model, tool, model],
        [model, tool, { ...tool, id: tool.id.toUpperCase(), name: 'more' }],
        [model, { ...tool, credentialName: model.credentialName }],
        [model, { ...tool, id: canary }],
        [model, { ...tool, name: secret }],
        [model, { ...tool, encryptedData: canary }]
    ]) {
        invalid(() => mapCredentials(slots, bindings))
        invalid(() => mapCredentials(refs, bindings, { direction: 'import' }))
    }
    invalid(() => mapCredentials(slots, [model, tool], { direction: 'import' }))
    invalid(() => mapCredentials(slots, [model, tool], { direction: 'unknown' }))
    invalid(() => mapCredentials({ credential: model.id, inputs: { auth: canary } }, [model]))
})

test('sensitive values in arbitrary keys, fields, header rows, prompts and encoded settings never appear in issues', () => {
    for (const key of [
        'authorization',
        'proxy-authorization',
        'openAiApiKey',
        'access_key_id',
        'credentials',
        'accessToken',
        'clientSecret',
        'encryptedData',
        'x-api-key',
        'pＡssword',
        'credential_id',
        '__proto__',
        'conStrucTor',
        'prototype',
        'a\u0000b',
        'a\u200bb',
        secret
    ]) {
        rejected({ [canary]: { [key]: canary } })
    }
    for (const key of ['key', 'name']) rejected({ headers: [{ [key]: 'Authorization', value: canary }] })
    for (const text of [
        secret,
        'please use Bearer ' + canary,
        'api_key=' + canary,
        'Password: ' + canary,
        'https://user:' + canary + '@example.invalid',
        'https://example.invalid/?token=' + canary,
        'https://example.invalid/?X-Amz-Signature=' + canary,
        'postgres://a:' + canary + '@localhost/db',
        encodeURIComponent('Authorization: Bearer ' + canary),
        'FILE-STORAGE::' + canary,
        'data:text/plain;base64,' + canary,
        ['-----BEGIN', 'RSA', 'PRIVATE', 'KEY-----'].join(' '),
        'ctu_live_' + canary,
        'ghp_' + canary,
        'npm_' + canary,
        JSON.stringify([{ clientSecret: canary }]),
        JSON.stringify({ credential: canary })
    ])
        rejected({ cards: [{ title: text }] })
    assert.deepEqual(validateSecrets({ description: 'Use a basic prompt to identify task-summaries in this dashboard.' }), [])
})

test('malformed objects are bounded and inspected without calling getters', () => {
    let called = false
    const getter = Object.defineProperty({}, 'credential', {
        enumerable: true,
        get() {
            called = true
            return canary
        }
    })
    const cycle = {}
    cycle.self = cycle
    for (const value of [
        getter,
        new Date(),
        new Proxy(
            {},
            {
                get() {
                    called = true
                }
            }
        ),
        new Array(2),
        cycle,
        Infinity,
        () => {},
        undefined,
        Array.from({ length: 70 }).reduce((acc) => [acc], {})
    ])
        rejected(value)
    assert.equal(called, false)
    assert.equal(validateSecrets(Array.from({ length: 25 }, () => ({ apiKey: canary }))).length, 20)
})
