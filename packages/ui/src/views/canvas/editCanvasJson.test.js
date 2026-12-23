import fs from 'fs'
import path from 'path'
import {
    canvasDocumentsEqual,
    canvasKindFromFlags,
    EDIT_CANVAS_JSON_MAX_BYTES,
    parseAndValidateEditedCanvas,
    pasteEventTargetsEditJsonDialog,
    serializeEditableCanvas,
    utf8ByteLength
} from './editCanvasJson'
import { generateExportFlowData } from '@/utils/genericHelper'

const node = (id, extra = {}) => ({
    id,
    type: extra.type || 'customNode',
    position: extra.position || { x: 10, y: 20 },
    data: {
        id,
        name: extra.name || 'chatOpenAI',
        label: extra.label || id,
        inputs: extra.inputs || { modelName: 'zz-test-model' },
        inputAnchors: extra.inputAnchors,
        outputAnchors: extra.outputAnchors,
        credential: extra.credential
    }
})

const canvas = (kindNodes, edges = [], extra = {}) =>
    JSON.stringify({
        nodes: kindNodes,
        edges,
        viewport: extra.viewport || { x: 0, y: 0, zoom: 1 },
        ...extra.rest
    })

describe('edit canvas JSON helpers', () => {
    test.each([
        [{}, 'chatflow'],
        [{ isAgentCanvas: true }, 'agent'],
        [{ isAgentCanvas: true, isAgentflowV2: true }, 'agentflow'],
        [{ isHarnessCanvas: true }, 'harness'],
        [{ isEtlCanvas: true }, 'etl']
    ])('maps editor flags %j to %s', (flags, kind) => {
        expect(canvasKindFromFlags(flags)).toBe(kind)
    })

    test('serializes the live save document, including unsaved node positions and credential ids', () => {
        const live = {
            nodes: [
                {
                    id: 'chatOpenAI_0',
                    type: 'customNode',
                    position: { x: 80, y: 40 },
                    data: { id: 'chatOpenAI_0', name: 'chatOpenAI', credential: 'cred-zz-test', inputs: { FLOWISE_CREDENTIAL_ID: '' } }
                }
            ],
            edges: [],
            viewport: { x: 4, y: 8, zoom: 0.5 }
        }
        const instance = {
            getNodes: () => live.nodes,
            toObject: () => live
        }
        const text = serializeEditableCanvas(instance)
        const parsed = JSON.parse(text)
        expect(parsed.nodes[0].position).toEqual({ x: 80, y: 40 })
        expect(parsed.nodes[0].data.credential).toBe('cred-zz-test')
        const exported = generateExportFlowData(
            parsed,
            ['chatOpenAI'],
            [{ id: 'cred-zz-test', name: 'ZZ-TEST', credentialName: 'openAIApi' }]
        )
        expect(JSON.stringify(exported)).not.toEqual(text)
    })

    test.each(['chatflow', 'agent', 'agentflow', 'harness', 'etl'])('accepts a valid %s canvas', (kind) => {
        const type = kind === 'agentflow' ? 'agentFlow' : 'customNode'
        const name =
            kind === 'harness' ? 'harnessChief' : kind === 'etl' ? 'csvFile' : kind === 'agentflow' ? 'startAgentflow' : 'chatOpenAI'
        const result = parseAndValidateEditedCanvas(canvas([node('n1', { type, name })]), { kind })
        expect(result.ok).toBe(true)
        expect(result.flow.nodes[0].id).toBe('n1')
    })

    test('keeps unknown fields, stable ids and credential references', () => {
        const text = canvas([node('keep_0', { credential: 'cred-zz-test', inputs: { prompt: 'ZZ-TEST-hello' } })], [], {
            rest: { customFlag: 'keep-me' }
        })
        const result = parseAndValidateEditedCanvas(text, { kind: 'chatflow' })
        expect(result.ok).toBe(true)
        expect(result.flow.customFlag).toBe('keep-me')
        expect(result.flow.nodes[0].id).toBe('keep_0')
        expect(result.flow.nodes[0].data.credential).toBe('cred-zz-test')
        expect(result.flow.nodes[0].data.inputs.prompt).toBe('ZZ-TEST-hello')
    })

    test('rejects malformed JSON and keeps the parse error', () => {
        const result = parseAndValidateEditedCanvas('{"nodes":', { kind: 'chatflow' })
        expect(result.ok).toBe(false)
        expect(result.flow).toBeNull()
        expect(result.errors[0]).toMatch(/JSON syntax/)
    })

    test('rejects a non-object root, missing arrays, duplicate ids, and dangling edges', () => {
        expect(parseAndValidateEditedCanvas('[]', { kind: 'harness' }).errors[0]).toMatch(/object/)
        expect(parseAndValidateEditedCanvas('{"nodes":{}}', { kind: 'etl' }).errors).toEqual(
            expect.arrayContaining(['nodes must be an array.', 'edges must be an array.'])
        )
        const duplicate = parseAndValidateEditedCanvas(canvas([node('a'), node('a')]), { kind: 'chatflow' })
        expect(duplicate.errors.some((line) => line.includes('Duplicate node id a'))).toBe(true)
        const dangling = parseAndValidateEditedCanvas(canvas([node('a')], [{ id: 'e1', source: 'a', target: 'missing' }]), {
            kind: 'agent'
        })
        expect(dangling.errors.some((line) => line.includes('target missing'))).toBe(true)
    })

    test('rejects invalid handles when the node lists them', () => {
        const source = node('src', {
            outputAnchors: [{ id: 'src-output-chatOpenAI-ChatOpenAI' }]
        })
        const target = node('dst', {
            inputAnchors: [{ id: 'dst-input-model-BaseChatModel' }]
        })
        const result = parseAndValidateEditedCanvas(
            canvas(
                [source, target],
                [{ id: 'e1', source: 'src', target: 'dst', sourceHandle: 'nope', targetHandle: 'dst-input-model-BaseChatModel' }]
            ),
            { kind: 'chatflow' }
        )
        expect(result.ok).toBe(false)
        expect(result.errors.some((line) => line.includes('source handle nope'))).toBe(true)
    })

    test('rejects an unsupported canvas type, prototype keys, infinite positions and oversized text', () => {
        expect(parseAndValidateEditedCanvas(canvas([node('a')]), { kind: 'marketplace' }).errors[0]).toMatch(/cannot be edited/)
        const polluted = parseAndValidateEditedCanvas('{"nodes":[],"edges":[],"__proto__":{"x":1}}', { kind: 'chatflow' })
        expect(polluted.ok).toBe(false)
        const infinite = parseAndValidateEditedCanvas(canvas([node('a', { position: { x: Infinity, y: 1 } })]), { kind: 'chatflow' })
        expect(infinite.errors.some((line) => line.includes('finite position'))).toBe(true)
        const huge = 'x'.repeat(EDIT_CANVAS_JSON_MAX_BYTES + 1)
        expect(utf8ByteLength(huge)).toBeGreaterThan(EDIT_CANVAS_JSON_MAX_BYTES)
        expect(parseAndValidateEditedCanvas(huge, { kind: 'chatflow' }).errors[0]).toMatch(/25 MB/)
    })

    test('treats equivalent documents as unchanged', () => {
        expect(canvasDocumentsEqual('{"nodes":[],"edges":[]}', { nodes: [], edges: [] })).toBe(true)
        expect(canvasDocumentsEqual('{"nodes":[],"edges":[]}', '{"nodes":[{"id":"a"}],"edges":[]}')).toBe(false)
    })

    test('accepts a connected agentflow v2 graph whose target handle is the target node id', () => {
        const start = {
            id: 'startAgentflow_0',
            type: 'agentFlow',
            position: { x: 8, y: 0 },
            data: {
                id: 'startAgentflow_0',
                name: 'startAgentflow',
                outputAnchors: [{ id: 'startAgentflow_0-output-startAgentflow', label: 'Start', name: 'startAgentflow' }]
            }
        }
        const reply = {
            id: 'directReplyAgentflow_0',
            type: 'agentFlow',
            position: { x: 300, y: 0 },
            data: {
                id: 'directReplyAgentflow_0',
                name: 'directReplyAgentflow',
                outputAnchors: [{ id: 'directReplyAgentflow_0-output-directReplyAgentflow' }]
            }
        }
        const text = canvas(
            [start, reply],
            [
                {
                    id: 'e-start-reply',
                    source: 'startAgentflow_0',
                    target: 'directReplyAgentflow_0',
                    sourceHandle: 'startAgentflow_0-output-startAgentflow',
                    targetHandle: 'directReplyAgentflow_0'
                }
            ]
        )
        expect(parseAndValidateEditedCanvas(text, { kind: 'agentflow' }).ok).toBe(true)
        const bundled = fs.readFileSync(path.join(__dirname, '../../../../cli/lib/templates/agentflow.json'), 'utf8')
        expect(parseAndValidateEditedCanvas(bundled, { kind: 'agentflow' }).ok).toBe(true)
        const marketplace = fs.readFileSync(path.join(__dirname, '../../../../server/marketplaces/agentflowsv2/Agentic RAG.json'), 'utf8')
        expect(parseAndValidateEditedCanvas(marketplace, { kind: 'agentflow' }).ok).toBe(true)
    })

    test('rejects a null outputAnchors entry and a missing or null node position', () => {
        const malformed = node('n1')
        malformed.data.outputAnchors = [null]
        const anchors = parseAndValidateEditedCanvas(canvas([malformed]), { kind: 'chatflow' })
        expect(anchors.ok).toBe(false)
        expect(anchors.errors.some((line) => line.includes('outputAnchors[0]'))).toBe(true)

        const missing = node('n2')
        delete missing.position
        expect(
            parseAndValidateEditedCanvas(canvas([missing]), { kind: 'harness' }).errors.some((line) => line.includes('finite position'))
        ).toBe(true)

        const empty = node('n3')
        empty.position = null
        expect(parseAndValidateEditedCanvas(canvas([empty]), { kind: 'etl' }).errors.some((line) => line.includes('finite position'))).toBe(
            true
        )
    })

    test('ignores paste events that have no dialog target', () => {
        expect(pasteEventTargetsEditJsonDialog({})).toBe(false)
        expect(pasteEventTargetsEditJsonDialog({ target: null })).toBe(false)
    })
})
