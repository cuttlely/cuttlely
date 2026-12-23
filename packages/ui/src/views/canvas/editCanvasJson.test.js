import fs from 'fs'
import path from 'path'
import {
    canvasDocumentsEqual,
    canvasKindFromFlags,
    EDIT_CANVAS_JSON_MAX_BYTES,
    EDIT_CANVAS_JSON_MAX_DEPTH,
    parseAndValidateEditedCanvas,
    pasteEventTargetsEditJsonDialog,
    serializeEditableCanvas,
    utf8ByteLength
} from './editCanvasJson'
import { generateExportFlowData } from '@/utils/genericHelper'
import { normalizeCanvasFlow } from '@/utils/normalizeCanvasFlow'

const node = (id, extra = {}) => ({
    id,
    type: extra.type || 'customNode',
    position: extra.position || { x: 10, y: 20 },
    data: {
        id,
        name: extra.name || 'chatOpenAI',
        label: extra.label || id,
        inputs: extra.inputs || { modelName: 'zz-test-model' },
        inputParams: extra.inputParams === undefined ? [] : extra.inputParams,
        inputAnchors: extra.inputAnchors === undefined ? [] : extra.inputAnchors,
        outputAnchors: extra.outputAnchors === undefined ? [] : extra.outputAnchors,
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
                inputs: {},
                inputParams: [],
                inputAnchors: [],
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
                inputs: {},
                inputParams: [],
                inputAnchors: [],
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

    test('rejects a null option inside output or input anchors and keeps the canvas unchanged', () => {
        const samplePath = path.join(__dirname, '../../../../server/marketplaces/chatflows/Advanced Structured Output Parser.json')
        const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'))
        expect(parseAndValidateEditedCanvas(JSON.stringify(sample), { kind: 'chatflow' }).ok).toBe(true)

        const llm = sample.nodes.find((entry) => entry.id === 'llmChain_0')
        llm.data.outputAnchors[0].options = [null]
        const malformedText = JSON.stringify(sample)
        const rejected = parseAndValidateEditedCanvas(malformedText, { kind: 'chatflow' })
        expect(rejected.ok).toBe(false)
        expect(rejected.flow).toBeNull()
        expect(rejected.errors.some((line) => line.includes('outputAnchors[0].options[0]'))).toBe(true)

        const normalized = normalizeCanvasFlow(JSON.parse(malformedText), new Map())
        expect(normalized.nodes.find((entry) => entry.id === 'llmChain_0').data.outputAnchors[0].options).toEqual([null])

        const canvasNodes = [{ id: 'keep' }]
        if (rejected.ok) canvasNodes.splice(0, canvasNodes.length, ...normalized.nodes)
        expect(canvasNodes).toEqual([{ id: 'keep' }])

        const inputAnchor = node('n4', {
            inputAnchors: [{ id: 'n4-in', options: [null] }]
        })
        expect(
            parseAndValidateEditedCanvas(canvas([inputAnchor]), { kind: 'chatflow' }).errors.some((line) =>
                line.includes('inputAnchors[0].options[0]')
            )
        ).toBe(true)

        const inputParam = node('n5', {
            inputParams: [{ id: 'n5-param', name: 'modelName', type: 'options', options: [null] }]
        })
        expect(
            parseAndValidateEditedCanvas(canvas([inputParam]), { kind: 'agent' }).errors.some((line) =>
                line.includes('inputParams[0].options[0]')
            )
        ).toBe(true)

        const nestedParam = node('n6', {
            inputParams: [
                { id: 'n6-tabs', name: 'mode', type: 'tabs', tabs: [null] },
                { id: 'n6-array', name: 'rows', type: 'array', array: [null] },
                { id: 'n6-grid', name: 'table', type: 'datagrid', datagrid: [null] }
            ]
        })
        const nestedErrors = parseAndValidateEditedCanvas(canvas([nestedParam]), { kind: 'etl' }).errors
        expect(nestedErrors.some((line) => line.includes('inputParams[0].tabs[0]'))).toBe(true)
        expect(nestedErrors.some((line) => line.includes('inputParams[1].array[0]'))).toBe(true)
        expect(nestedErrors.some((line) => line.includes('inputParams[2].datagrid[0]'))).toBe(true)
    })

    test('rejects a null or missing list that a parameter or anchor type needs', () => {
        const samplePath = path.join(__dirname, '../../../../server/marketplaces/chatflows/Conversation Chain.json')
        const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'))
        expect(parseAndValidateEditedCanvas(JSON.stringify(sample), { kind: 'chatflow' }).ok).toBe(true)

        const openai = sample.nodes.find((entry) => entry.id === 'chatOpenAI_0')
        const imageResolution = openai.data.inputParams.find((param) => param.name === 'imageResolution')
        imageResolution.options = null
        const nullOptionsText = JSON.stringify(sample)
        const nullOptions = parseAndValidateEditedCanvas(nullOptionsText, { kind: 'chatflow' })
        expect(nullOptions.ok).toBe(false)
        expect(nullOptions.flow).toBeNull()
        expect(nullOptions.errors.some((line) => line.includes('inputParams[11].options'))).toBe(true)

        const normalizedNull = normalizeCanvasFlow(JSON.parse(nullOptionsText), new Map())
        expect(normalizedNull.nodes.find((entry) => entry.id === 'chatOpenAI_0').data.inputParams[11].options).toBeNull()

        const canvasNodes = [{ id: 'keep' }]
        if (nullOptions.ok) canvasNodes.splice(0, canvasNodes.length, ...normalizedNull.nodes)
        expect(canvasNodes).toEqual([{ id: 'keep' }])

        const missingSample = JSON.parse(fs.readFileSync(samplePath, 'utf8'))
        const missingParam = missingSample.nodes
            .find((entry) => entry.id === 'chatOpenAI_0')
            .data.inputParams.find((param) => param.name === 'imageResolution')
        delete missingParam.options
        const missingOptions = parseAndValidateEditedCanvas(JSON.stringify(missingSample), { kind: 'chatflow' })
        expect(missingOptions.ok).toBe(false)
        expect(missingOptions.errors.some((line) => line.includes('inputParams[11].options'))).toBe(true)

        const cases = [
            [{ inputParams: [{ id: 'p-multi', name: 'tools', type: 'multiOptions', options: null }] }, 'inputParams[0].options'],
            [{ inputParams: [{ id: 'p-tabs', name: 'mode', type: 'tabs' }] }, 'inputParams[0].tabs'],
            [{ inputParams: [{ id: 'p-array', name: 'rows', type: 'array', array: null }] }, 'inputParams[0].array'],
            [{ inputParams: [{ id: 'p-grid', name: 'table', type: 'datagrid' }] }, 'inputParams[0].datagrid'],
            [
                {
                    inputParams: [
                        {
                            id: 'p-nested-tab',
                            name: 'mode',
                            type: 'tabs',
                            tabs: [{ id: 'p-nested-tab-opt', name: 'choice', type: 'options', options: null }]
                        }
                    ]
                },
                'inputParams[0].tabs[0].options'
            ],
            [
                {
                    inputParams: [
                        {
                            id: 'p-nested-array',
                            name: 'rows',
                            type: 'array',
                            array: [{ id: 'p-nested-array-opt', name: 'choice', type: 'multiOptions' }]
                        }
                    ]
                },
                'inputParams[0].array[0].options'
            ],
            [{ outputAnchors: [{ id: 'out-opt', type: 'options', options: null }] }, 'outputAnchors[0].options'],
            [{ inputAnchors: [{ id: 'in-opt', type: 'options' }] }, 'inputAnchors[0].options']
        ]
        cases.forEach(([extra, fragment], index) => {
            const rejected = parseAndValidateEditedCanvas(canvas([node(`need-${index}`, extra)]), { kind: 'chatflow' })
            expect(rejected.ok).toBe(false)
            expect(rejected.errors.some((line) => line.includes(fragment))).toBe(true)
        })
    })

    test('rejects null, missing and non-object data.inputs and other renderer fields that would crash Apply', () => {
        const samplePath = path.join(__dirname, '../../../../server/marketplaces/chatflows/Conversation Chain.json')
        const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'))
        expect(parseAndValidateEditedCanvas(JSON.stringify(sample), { kind: 'chatflow' }).ok).toBe(true)
        const openai = sample.nodes.find((entry) => entry.id === 'chatOpenAI_0')
        expect(openai).toBeTruthy()

        const rejectInputs = (mutate) => {
            const edited = JSON.parse(JSON.stringify(sample))
            const nodeEntry = edited.nodes.find((entry) => entry.id === 'chatOpenAI_0')
            mutate(nodeEntry)
            const rejected = parseAndValidateEditedCanvas(JSON.stringify(edited), { kind: 'chatflow' })
            expect(rejected.ok).toBe(false)
            expect(rejected.errors.some((line) => line.includes('data.inputs'))).toBe(true)
            expect(rejected.flow).toBeNull()
        }
        rejectInputs((nodeEntry) => {
            nodeEntry.data.inputs = null
        })
        rejectInputs((nodeEntry) => {
            delete nodeEntry.data.inputs
        })
        rejectInputs((nodeEntry) => {
            nodeEntry.data.inputs = 'model'
        })
        rejectInputs((nodeEntry) => {
            nodeEntry.data.inputs = []
        })

        const cases = [
            [
                () => {
                    const broken = node('no-type')
                    delete broken.type
                    return canvas([broken])
                },
                'chatflow',
                'needs a type'
            ],
            [
                () => {
                    const broken = node('no-data-id')
                    delete broken.data.id
                    return canvas([broken])
                },
                'chatflow',
                'needs data.id'
            ],
            [
                () => {
                    const broken = node('bad-outputs')
                    broken.data.outputs = null
                    return canvas([broken])
                },
                'chatflow',
                'data.outputs'
            ],
            [
                () => {
                    const broken = node('bad-param-type', {
                        inputParams: [{ id: 'p1', name: 'modelName' }]
                    })
                    return canvas([broken])
                },
                'agent',
                'needs a string type'
            ],
            [
                () => {
                    const broken = node('sticky', { type: 'stickyNote', name: 'stickyNote' })
                    broken.data.inputParams = []
                    return canvas([broken])
                },
                'chatflow',
                'sticky note needs an inputParams entry'
            ],
            [
                () => {
                    const broken = node('flow', { type: 'agentFlow', name: 'startAgentflow' })
                    delete broken.data.inputParams
                    return canvas([broken])
                },
                'agentflow',
                'inputParams must be an array'
            ],
            [() => canvas([node('src'), node('dst')], [{ source: 'src', target: 'dst' }]), 'harness', 'needs a string id'],
            [
                () => canvas([node('src'), node('dst')], [{ id: 'e1', source: 'src', target: 'dst', sourceHandle: 1 }]),
                'etl',
                'sourceHandle must be a string'
            ],
            [
                () => canvas([node('src'), node('dst')], [{ id: 'e1', source: 'src', target: 'dst', data: null }]),
                'chatflow',
                'data must be an object'
            ],
            [
                () => {
                    const child = node('child')
                    child.parentNode = 'missing-parent'
                    child.extent = 'parent'
                    return canvas([child])
                },
                'agentflow',
                'parentNode missing-parent'
            ]
        ]
        cases.forEach(([build, kind, fragment]) => {
            const rejected = parseAndValidateEditedCanvas(build(), { kind })
            expect({ fragment, ok: rejected.ok, errors: rejected.errors }).toEqual({
                fragment,
                ok: false,
                errors: expect.arrayContaining([expect.stringContaining(fragment)])
            })
        })

        const harnessSample = node('chief_0', { name: 'harnessChief' })
        delete harnessSample.data.inputParams
        delete harnessSample.data.inputAnchors
        delete harnessSample.data.outputAnchors
        expect(parseAndValidateEditedCanvas(canvas([harnessSample]), { kind: 'harness' }).ok).toBe(true)
    })

    test('accepts the unchanged bundled chatflow, classic agent, agentflow v2 and harness fixtures', () => {
        const groups = [
            ['chatflow', path.join(__dirname, '../../../../server/marketplaces/chatflows')],
            ['agent', path.join(__dirname, '../../../../server/marketplaces/agentflows')],
            ['agentflow', path.join(__dirname, '../../../../server/marketplaces/agentflowsv2')]
        ]
        const fixtures = []
        groups.forEach(([kind, dir]) => {
            fs.readdirSync(dir)
                .filter((name) => name.endsWith('.json'))
                .forEach((name) => fixtures.push({ kind, file: path.join(dir, name) }))
        })
        fs.readdirSync(path.join(__dirname, '../../../../../samples/harnesses'))
            .filter((name) => name.endsWith('.canvas.json'))
            .forEach((name) => fixtures.push({ kind: 'harness', file: path.join(__dirname, '../../../../../samples/harnesses', name) }))
        fixtures.push({ kind: 'agentflow', file: path.join(__dirname, '../../../../cli/lib/templates/agentflow.json') })
        expect(fixtures).toHaveLength(53)
        fixtures.forEach(({ kind, file }) => {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
            const text = typeof parsed.flowData === 'string' ? parsed.flowData : JSON.stringify(parsed)
            const result = parseAndValidateEditedCanvas(text, { kind })
            expect({ file, ok: result.ok, errors: result.errors }).toEqual({ file, ok: true, errors: [] })
        })
    })

    test('ignores paste events that have no dialog target', () => {
        expect(pasteEventTargetsEditJsonDialog({})).toBe(false)
        expect(pasteEventTargetsEditJsonDialog({ target: null })).toBe(false)
    })
})

describe('renderer-safe Apply', () => {
    test('refuses self-parenting and indirect parent cycles but allows siblings and forward references', () => {
        const check = (parents) =>
            parseAndValidateEditedCanvas(
                canvas(Object.entries(parents).map(([id, parentNode]) => ({ ...node(id, { type: 'iteration' }), parentNode }))),
                { kind: 'agentflow' }
            )
        expect(check({ a: 'a' }).errors.join(' ')).toMatch(/parentNode cycle/)
        expect(check({ a: 'b', b: 'c', c: 'b' }).flow).toBeNull()
        expect(check({ a: 'b', b: 'c', c: null, d: 'b' }).ok).toBe(true)
    })

    test('bounds parent nesting even when the nodes are already in parent-first order', () => {
        const chain = Array.from({ length: EDIT_CANVAS_JSON_MAX_DEPTH + 1 }, (_, i) => ({
            ...node(String(i), { type: 'iteration' }),
            parentNode: i ? String(i - 1) : undefined
        }))
        expect(parseAndValidateEditedCanvas(canvas(chain.slice(0, -1)), { kind: 'agentflow' }).ok).toBe(true)
        expect(parseAndValidateEditedCanvas(canvas(chain), { kind: 'agentflow' }).errors.join(' ')).toMatch(/parentNode nesting/)
        expect(parseAndValidateEditedCanvas(canvas(chain.reverse()), { kind: 'agentflow' }).flow).toBeNull()
    })

    test.each(['chatflow', 'agentflow'])('checks sticky note colors against the %s renderer', (kind) => {
        const sticky = node('note', { type: 'stickyNote', inputParams: [{ name: 'note', type: 'string' }] })
        sticky.data.color = 'red'
        expect(parseAndValidateEditedCanvas(canvas([sticky]), { kind }).errors.join(' ')).toMatch(/color/)
        sticky.data.color = '#f00'
        expect(parseAndValidateEditedCanvas(canvas([sticky]), { kind }).ok).toBe(true)
    })

    test('only accepts the canonical Start handle on the CLI template with empty output anchors', () => {
        const flow = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../cli/lib/templates/agentflow.json'), 'utf8'))
        flow.edges[0].sourceHandle = 'startAgentflow_0-output-ghost'
        expect(parseAndValidateEditedCanvas(JSON.stringify(flow), { kind: 'agentflow' }).flow).toBeNull()
    })

    test('distinguishes omitted compact anchors from explicit empty lists and hidden plugs', () => {
        const src = node('src')
        const dst = node('dst')
        const edge = { id: 'link', source: 'src', target: 'dst', sourceHandle: 'src-output-out', targetHandle: 'dst-input-in' }
        const check = () => parseAndValidateEditedCanvas(canvas([src, dst], [edge]), { kind: 'harness' })
        expect(check().errors).toHaveLength(2)
        delete src.data.outputAnchors
        delete dst.data.inputAnchors
        delete dst.data.inputParams
        expect(check().ok).toBe(true)
        dst.data.inputParams = [{ name: 'in', type: 'string', id: edge.targetHandle, acceptVariable: true, hidden: true }]
        dst.data.inputAnchors = []
        expect(check().flow).toBeNull()
        dst.data.inputParams[0].hidden = false
        expect(check().ok).toBe(true)
    })

    test('an output dropdown only exposes the selected option and dedicated anchors', () => {
        const options = [
            { name: 'one', id: 'first' },
            { name: 'two', id: 'second' },
            { name: 'three', id: 'third', isAnchor: true }
        ]
        const src = node('s', { outputAnchors: [{ type: 'options', name: 'output', options }] })
        src.data.outputs = { output: 'one' }
        const check = (sourceHandle) =>
            parseAndValidateEditedCanvas(canvas([src, node('d')], [{ id: 'e', source: 's', target: 'd', sourceHandle }]), {
                kind: 'chatflow'
            }).ok
        expect(check('first')).toBe(true)
        expect(check('second')).toBe(false)
        expect(check('third')).toBe(true)
    })

    test.each([
        { agentTools: [null] },
        { agentTools: '[]' },
        { llmTools: [{ llmSelectedTool: {} }] },
        { agentKnowledgeVSEmbeddings: [false] },
        { agentModel: 'test', agentModelConfig: { customModel: 123 } },
        { agentModelConfig: { modelName: {} } }
    ])('rejects malformed tool and model values %j', (inputs) => {
        const card = node('agent_0', { type: 'agentFlow', name: 'agentAgentflow', inputs })
        const result = parseAndValidateEditedCanvas(canvas([card]), { kind: 'agentflow' })
        expect(result.errors.join(' ')).toMatch(/inputs/)
        expect(result.flow).toBeNull()
    })
    test.each(['chatflow', 'agent', 'etl', 'harness'])('checks both sides of %s handles even when one side is empty', (kind) => {
        const src = node('source', { inputParams: [{ id: 'param', name: 'credential', type: 'string' }], outputAnchors: [{ id: 'out' }] })
        const dst = node('target', { inputAnchors: [{ id: 'in', name: 'model', type: 'model' }], outputAnchors: [{ id: 'other' }] })
        const check = (sourceHandle, targetHandle) =>
            parseAndValidateEditedCanvas(
                canvas([src, dst], [{ id: 'edge', source: 'source', target: 'target', sourceHandle, targetHandle }]),
                { kind }
            ).ok
        expect(check('out', 'in')).toBe(true)
        expect(check('param', 'in')).toBe(false)
        expect(check('out', 'other')).toBe(false)
        src.data.outputAnchors = []
        expect(check('param', 'in')).toBe(false)
    })
    test('refuses unsafe display data, nested array rows, and malformed IDs without throwing', () => {
        const bad = node('x', {
            inputParams: [{ name: 'steps', type: 'array', array: [{ name: 'name', type: 'string' }] }],
            inputs: { steps: [null] }
        })
        expect(parseAndValidateEditedCanvas(canvas([bad]), { kind: 'chatflow' }).ok).toBe(false)
        const unsafe = node('x')
        unsafe.data.inputParams = [{ type: 'string', name: 'foo', label: {} }]
        expect(parseAndValidateEditedCanvas(canvas([unsafe]), { kind: 'chatflow' }).ok).toBe(false)
        expect(parseAndValidateEditedCanvas(canvas([node({ toString: 1 })]), { kind: 'chatflow' }).ok).toBe(false)
    })
})
