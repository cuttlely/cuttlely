import fs from 'node:fs'
import path from 'node:path'
import { AppError } from '../../errors/appError'
import { realParts } from '../builder/testRealParts'
import { validateFlowData } from '../validation'
import { validatePortableCanvas } from './portable'

jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: jest.fn() }))
jest.mock('../schedule', () => ({ resolveScheduleCron: jest.fn() }))

// Exercise the same raw file that flow init copies into a developer's project.
const template = fs.readFileSync(path.resolve(__dirname, '../../../../cli/lib/templates/agentflow.json'), 'utf8')
const canvas = () => JSON.parse(template)
const parts = realParts(['startAgentflow', 'directReplyAgentflow'])

function refuse(raw: unknown, definitions = parts) {
    try {
        validatePortableCanvas(raw, definitions)
    } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect(error).toMatchObject({ statusCode: 400 })
        expect((error as AppError).message).not.toContain('DO_NOT_ECHO')
        return
    }
    throw new Error('Unsupported canvas was accepted')
}

test('the packaged initial canvas and a Studio edit pass both validators with exact layout and order', () => {
    const raw = canvas()
    expect(validatePortableCanvas(raw, parts)).toBe(raw)
    raw.nodes[1].data.inputs.directReplyMessage = 'Welcome back!\nSales are up 15% — total $125. 🎉'
    raw.nodes[1].data.title = 'Greeting'
    raw.nodes[1].data.selected = false
    Object.assign(raw.nodes[0], {
        width: 130,
        height: 45,
        selected: false,
        dragging: false,
        positionAbsolute: { x: -123.6, y: 234.5 },
        measured: { width: 130, height: 45 }
    })
    raw.nodes.reverse()
    raw.edges[0].selected = false
    raw.viewport = { x: -14.2, y: 84, zoom: 1.25 }
    const saved = JSON.stringify(raw)
    expect(validatePortableCanvas(raw, parts)).toBe(raw)
    expect(JSON.stringify(raw)).toBe(saved)
    expect(validateFlowData(raw.nodes, raw.edges, parts as any)).toEqual([])
})

test('only the installed built-in definitions are accepted and no node is run', () => {
    const raw = canvas()
    const run = jest.fn()
    const node = { ...parts.startAgentflow, init: run, run }
    const installed = { ...parts, startAgentflow: node }
    expect(validatePortableCanvas(raw, installed)).toBe(raw)
    refuse(raw, {})
    for (const mismatch of [{ version: 9 }, { type: 'Other' }, { nodePack: 'external' }, { inputs: [] }, { credential: {} }])
        refuse(raw, { ...parts, startAgentflow: { ...node, ...mismatch } })
    expect(run).not.toHaveBeenCalled()
})

test.each([
    ' ',
    'x'.repeat(4097),
    '{{ $flow.input }}',
    '$vars.private',
    '${DO_NOT_ECHO}',
    '<img src=x>',
    '&#60;iframe&#62;',
    '[file](https://example.invalid)',
    'data:text/plain,DO_NOT_ECHO',
    'FILE-STORAGE::DO_NOT_ECHO',
    'Bearer DO_NOT_ECHO',
    'sk-' + 'DO_NOT_ECHO',
    'npm_DO_NOT_ECHO',
    'xai-' + 'DO_NOT_ECHO',
    'ctu_test_DO_NOT_ECHO',
    '[REDACTED]',
    'apiKey = DO_NOT_ECHO',
    'abc\u202eexample',
    'ＡＰＩ＿ＫＥＹ: DO_NOT_ECHO'
])('refuses non-static or unsafe text in editable fields (case %#)', (value) => {
    for (const key of ['label', 'title', 'directReplyMessage']) {
        const raw = canvas()
        const data = raw.nodes[1].data
        if (key === 'directReplyMessage') data.inputs.directReplyMessage = value
        else data[key] = value
        refuse(raw)
    }
})

test('rejects overrides, unsupported settings and hidden data at every layer', () => {
    const edit = (fn: (raw: any) => void) => {
        const raw = canvas()
        fn(raw)
        refuse(raw)
    }
    for (const key of ['formatVersion', 'name', 'kind', 'canvas', 'references', 'isPublic', 'deployed', 'chatbotConfig', 'constructor'])
        edit((raw) => (raw[key] = 'DO_NOT_ECHO'))
    for (const value of ['formInput', 'webhookTrigger', 'scheduleInput']) edit((raw) => (raw.nodes[0].data.inputs.startInputType = value))
    for (const key of ['credential', 'FLOWISE_CREDENTIAL_ID', 'agentTools', 'overrideConfig', 'uploads', 'value', 'DO_NOT_ECHO'])
        edit((raw) => (raw.nodes[1].data.inputs[key] = 'DO_NOT_ECHO'))
    edit((raw) => (raw.nodes[0].data.inputParams[0].options[0].label = 'DO_NOT_ECHO'))
    edit((raw) => (raw.nodes[1].data.inputParams[0].acceptVariable = false))
    edit((raw) => (raw.nodes[1].data.outputs.hidden = 'DO_NOT_ECHO'))
    edit((raw) => (raw.nodes[0].data.credential = 'DO_NOT_ECHO'))
    edit((raw) => (raw.nodes[0].data.name = 'toolAgentflow'))
    edit((raw) => (raw.nodes[0].type = 'customNode'))
    edit((raw) => (raw.nodes[0].data.id = raw.nodes[1].id))
    edit((raw) => (raw.nodes[1].id = raw.nodes[0].id))
    edit((raw) => raw.nodes.push(raw.nodes[1]))
    edit((raw) => (raw.edges[0].source = raw.nodes[1].id))
    edit((raw) => (raw.edges[0].targetHandle = 'DO_NOT_ECHO'))
    edit((raw) => (raw.edges[0].id = 'sk-' + 'DO_NOT_ECHO'))
    edit((raw) => (raw.edges[0].id = 'e_ctu_live_DO_NOT_ECHO'))
    edit((raw) => (raw.edges[0].data = { url: 'DO_NOT_ECHO' }))
    edit((raw) => (raw.edges = []))
    edit((raw) => (raw.nodes[0].position.x = Infinity))
    edit((raw) => (raw.nodes[0].position.x = 1e7))
    edit((raw) => (raw.viewport = { x: 0, y: 0, zoom: 0 }))
    edit((raw) => (raw.nodes[0].height = -1))
    edit((raw) => (raw.nodes[0].measured = { width: 30 }))
    edit((raw) => (raw.nodes[0].selected = 'true'))
})

test('bounds malformed input and never evaluates getters or serialization hooks', () => {
    const getter = jest.fn()
    const raw = canvas()
    Object.defineProperty(raw, 'nodes', { get: getter })
    refuse(raw)
    refuse({ ...canvas(), toJSON: getter })
    expect(getter).not.toHaveBeenCalled()
    const nested = canvas()
    let pointer = nested
    for (let i = 0; i < 10000; i++) pointer = pointer.deeper = {}
    refuse(nested)
    const circular = canvas()
    circular.nodes[0].data.inputs.loop = circular
    refuse(circular)
    for (const value of [null, template, [], {}, { ...canvas(), nodes: [null, null] }, { ...canvas(), extra: 'é'.repeat(65536) }])
        refuse(value)
})
