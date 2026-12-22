import { applyVisibleInputDefaults, generateExportFlowData, showHideInputs } from './genericHelper'

describe('showHideInputs – declared defaults of sibling fields', () => {
    const buildParams = () => [
        {
            label: 'Schedule Type',
            name: 'scheduleType',
            type: 'options',
            default: 'visualPicker',
            show: { startInputType: 'scheduleInput' }
        },
        {
            label: 'Schedule Input Mode',
            name: 'scheduleInputMode',
            type: 'options',
            default: 'text',
            show: { startInputType: 'scheduleInput' }
        },
        {
            label: 'Frequency',
            name: 'scheduleFrequency',
            type: 'options',
            show: { startInputType: 'scheduleInput', scheduleType: 'visualPicker' }
        },
        {
            label: 'Default Input',
            name: 'scheduleDefaultInput',
            type: 'string',
            show: { startInputType: 'scheduleInput', scheduleInputMode: 'text' }
        }
    ]

    it('shows fields whose `show` references a sibling default value, even if the sibling key is absent', () => {
        const nodeData = {
            inputParams: buildParams(),
            inputs: { startInputType: 'scheduleInput' }
        }

        const result = showHideInputs(nodeData, 'inputParams')
        const byName = Object.fromEntries(result.map((p) => [p.name, p.display]))

        expect(byName.scheduleType).toBe(true)
        expect(byName.scheduleInputMode).toBe(true)
        expect(byName.scheduleFrequency).toBe(true)
        expect(byName.scheduleDefaultInput).toBe(true)
    })

    it('explicit value overrides declared default', () => {
        const nodeData = {
            inputParams: buildParams(),
            inputs: { startInputType: 'scheduleInput', scheduleType: 'cronExpression' }
        }

        const result = showHideInputs(nodeData, 'inputParams')
        const byName = Object.fromEntries(result.map((p) => [p.name, p.display]))

        expect(byName.scheduleFrequency).toBe(false)
        // scheduleInputMode default still applies — Default Input stays visible.
        expect(byName.scheduleDefaultInput).toBe(true)
    })

    it('does not synthesize defaults for fields without a declared `default`', () => {
        const params = [
            { label: 'Other', name: 'other', type: 'string' /* no default */ },
            { label: 'Sib', name: 'sib', type: 'string', show: { other: 'expected' } }
        ]
        const nodeData = { inputParams: params, inputs: {} }

        const result = showHideInputs(nodeData, 'inputParams')
        const byName = Object.fromEntries(result.map((p) => [p.name, p.display]))

        expect(byName.sib).toBe(false)
    })

    it('keeps Form Input fields hidden when type switches to scheduleInput', () => {
        // Sanity: the fix should not accidentally make form-input fields visible
        // after switching away from formInput.
        const params = [
            ...buildParams(),
            {
                label: 'Form Title',
                name: 'formTitle',
                type: 'string',
                show: { startInputType: 'formInput' }
            }
        ]
        const nodeData = {
            inputParams: params,
            // Lingering form values from before the type switch:
            inputs: { startInputType: 'scheduleInput', formTitle: 'leftover' }
        }

        const result = showHideInputs(nodeData, 'inputParams')
        const byName = Object.fromEntries(result.map((p) => [p.name, p.display]))

        expect(byName.formTitle).toBe(false)
    })
})

describe('applyVisibleInputDefaults', () => {
    const buildParams = () => [
        {
            name: 'scheduleType',
            type: 'options',
            default: 'visualPicker',
            show: { startInputType: 'scheduleInput' }
        },
        {
            name: 'scheduleInputMode',
            type: 'options',
            default: 'text',
            show: { startInputType: 'scheduleInput' }
        },
        // Hidden in this scenario — its default must NOT be merged.
        {
            name: 'formTitle',
            type: 'string',
            default: 'Untitled Form',
            show: { startInputType: 'formInput' }
        },
        // Visible but no default — stays missing.
        {
            name: 'scheduleFrequency',
            type: 'options',
            show: { startInputType: 'scheduleInput', scheduleType: 'visualPicker' }
        }
    ]

    it('writes declared defaults for currently visible fields whose value is missing', () => {
        const result = applyVisibleInputDefaults(buildParams(), { startInputType: 'scheduleInput' })

        expect(result.scheduleType).toBe('visualPicker')
        expect(result.scheduleInputMode).toBe('text')
    })

    it('does not synthesize defaults for hidden fields', () => {
        const result = applyVisibleInputDefaults(buildParams(), { startInputType: 'scheduleInput' })

        expect(result).not.toHaveProperty('formTitle')
    })

    it('does not synthesize defaults for fields without a `default`', () => {
        const result = applyVisibleInputDefaults(buildParams(), { startInputType: 'scheduleInput' })

        expect(result).not.toHaveProperty('scheduleFrequency')
    })

    it('preserves existing values, including falsy ones (empty string, false, 0, null)', () => {
        const params = [
            { name: 'a', type: 'string', default: 'fallback' },
            { name: 'b', type: 'boolean', default: 'fallback' },
            { name: 'c', type: 'number', default: 'fallback' },
            { name: 'd', type: 'string', default: 'fallback' }
        ]
        const result = applyVisibleInputDefaults(params, { a: '', b: false, c: 0, d: null })

        expect(result.a).toBe('')
        expect(result.b).toBe(false)
        expect(result.c).toBe(0)
        expect(result.d).toBeNull()
    })

    it('does not mutate the input map', () => {
        const inputs = { startInputType: 'scheduleInput' }
        const inputsBefore = { ...inputs }
        applyVisibleInputDefaults(buildParams(), inputs)
        expect(inputs).toEqual(inputsBefore)
    })

    it('handles undefined or null inputs gracefully', () => {
        expect(() => applyVisibleInputDefaults(buildParams(), undefined)).not.toThrow()
        expect(() => applyVisibleInputDefaults(buildParams(), null)).not.toThrow()
    })
})

describe('export of a node that is not installed', () => {
    const savedNode = {
        id: 'n1',
        position: { x: 1, y: 2 },
        data: {
            id: 'n1',
            label: 'Sample Pack Node',
            version: 1,
            name: 'samplePackNode',
            type: 'SamplePackNode',
            nodePack: 'sample-pack',
            inputs: { samplePackApi_CREDENTIAL_ID: 'cred-1', note: 'keep me' },
            extra: { untouched: true }
        }
    }

    it('keeps the missing node byte-identical and still exports a loaded node', () => {
        const saved = { nodes: [savedNode], edges: [{ id: 'e1' }] }
        const exported = generateExportFlowData(JSON.parse(JSON.stringify(saved)), ['chatOpenAI'])
        expect(JSON.stringify(exported.nodes[0])).toBe(JSON.stringify(saved.nodes[0]))
        expect(JSON.stringify(exported)).toBe(JSON.stringify(saved))

        const loaded = {
            nodes: [
                {
                    id: 'n2',
                    data: {
                        id: 'n2',
                        label: 'Sample Pack Node',
                        version: 1,
                        name: 'samplePackNode',
                        type: 'SamplePackNode',
                        nodePack: 'sample-pack',
                        baseClasses: ['SamplePackNode'],
                        inputParams: [{ name: 'note', type: 'string' }],
                        inputAnchors: [],
                        inputs: { note: 'keep me', samplePackApi_CREDENTIAL_ID: 'cred-1' },
                        outputAnchors: [],
                        outputs: {},
                        selected: false
                    }
                }
            ],
            edges: []
        }
        const out = generateExportFlowData(JSON.parse(JSON.stringify(loaded)), ['samplePackNode'])
        expect(out.nodes[0].data.nodePack).toBe('sample-pack')
        expect(out.nodes[0].data.inputs.samplePackApi_CREDENTIAL_ID).toBe('cred-1')
        expect(out.nodes[0].data.inputs.note).toBe('keep me')
    })

    it('strips secrets and credential ids from a node the catalog does not list', () => {
        const secret = 'pack-password-must-not-travel'
        const fileBody = 'pack-file-must-not-travel'
        const folderBody = 'pack-folder-must-not-travel'
        const credentialId = 'pack-cred-id-must-not-travel'
        const flow = {
            nodes: [
                {
                    id: 'n1',
                    position: { x: 4, y: 5 },
                    data: {
                        id: 'n1',
                        label: 'Sample Pack Node',
                        name: 'samplePackNode',
                        type: 'SamplePackNode',
                        nodePack: 'sample-pack',
                        credential: credentialId,
                        inputParams: [
                            { name: 'note', type: 'string' },
                            { name: 'secretField', type: 'password' },
                            { name: 'upload', type: 'file' },
                            { name: 'directory', type: 'folder' }
                        ],
                        inputs: {
                            note: 'keep me',
                            secretField: secret,
                            upload: fileBody,
                            directory: folderBody,
                            FLOWISE_CREDENTIAL_ID: credentialId,
                            agentModel: { credential: '', modelName: 'gpt-5.6-luna' }
                        },
                        extra: { untouched: true }
                    }
                }
            ],
            edges: [{ id: 'e1' }]
        }
        const stripped = generateExportFlowData(JSON.parse(JSON.stringify(flow)), ['chatOpenAI'])
        const text = JSON.stringify(stripped)
        expect(stripped.nodes).toHaveLength(1)
        expect(stripped.nodes[0].data.name).toBe('samplePackNode')
        expect(stripped.nodes[0].data.nodePack).toBe('sample-pack')
        expect(stripped.nodes[0].data.extra).toEqual({ untouched: true })
        expect(stripped.nodes[0].position).toEqual({ x: 4, y: 5 })
        expect(stripped.nodes[0].data.inputs.note).toBe('keep me')
        expect(stripped.nodes[0].data.inputs.agentModel).toEqual({ credential: '', modelName: 'gpt-5.6-luna' })
        expect(stripped.nodes[0].data.inputs.secretField).toBeUndefined()
        expect(stripped.nodes[0].data.inputs.upload).toBeUndefined()
        expect(stripped.nodes[0].data.inputs.directory).toBeUndefined()
        expect(stripped.nodes[0].data.credential).toBeUndefined()
        expect(text).not.toContain('FLOWISE_CREDENTIAL_ID')
        expect(text).not.toContain(secret)
        expect(text).not.toContain(fileBody)
        expect(text).not.toContain(folderBody)
        expect(text).not.toContain(credentialId)

        const named = generateExportFlowData(
            JSON.parse(JSON.stringify(flow)),
            ['chatOpenAI'],
            [{ id: credentialId, name: 'Pack key', credentialName: 'samplePackApi' }]
        )
        expect(named.nodes[0].data.credential).toEqual({ $credential: { name: 'Pack key', credentialName: 'samplePackApi' } })
        expect(named.nodes[0].data.inputs.note).toBe('keep me')
        expect(JSON.stringify(named)).not.toContain(credentialId)
        expect(JSON.stringify(named)).not.toContain(secret)
    })

    it('exports the Rules text and its cap on a PostgreSQL MCP node, so an import gets both back', () => {
        const rules = 'Use monthly_sales for sales by month.\nWrite shop names as stores has them, for example Old Town.'
        const flow = {
            nodes: [
                {
                    id: 'postgreSQLMCP_0',
                    data: {
                        id: 'postgreSQLMCP_0',
                        label: 'PostgreSQL MCP',
                        version: 1.3,
                        name: 'postgreSQLMCP',
                        type: 'PostgreSQL MCP Tool',
                        baseClasses: ['Tool'],
                        inputParams: [
                            { name: 'analystRelations', type: 'asyncMultiOptions' },
                            { name: 'analystRules', type: 'string', rows: 6, maxLength: 2000 }
                        ],
                        inputAnchors: [],
                        inputs: { analystRelations: '["public.monthly_sales"]', analystRules: rules },
                        outputAnchors: [],
                        outputs: {},
                        selected: false
                    }
                }
            ],
            edges: []
        }
        const out = JSON.parse(JSON.stringify(generateExportFlowData(JSON.parse(JSON.stringify(flow)), ['postgreSQLMCP'])))
        expect(out.nodes[0].data.inputs.analystRules).toBe(rules)
        expect(out.nodes[0].data.inputParams.find((param) => param.name === 'analystRules').maxLength).toBe(2000)
    })

    it('keeps a string and a json value, including secret-shaped text, and still skips password and file', () => {
        const marker = 'FAKE_MARKER_EXPORT'
        const flow = {
            nodes: [
                {
                    id: 'n1',
                    data: {
                        id: 'n1',
                        label: 'Model',
                        name: 'chatOpenAI',
                        type: 'ChatOpenAI',
                        inputParams: [
                            { name: 'prompt', type: 'string' },
                            { name: 'config', type: 'json' },
                            { name: 'secretField', type: 'password' },
                            { name: 'upload', type: 'file' }
                        ],
                        inputAnchors: [],
                        inputs: {
                            prompt: `hello ${marker}`,
                            config: { token: marker },
                            secretField: `sk-${marker}`,
                            upload: marker
                        },
                        outputAnchors: [],
                        outputs: {},
                        selected: true
                    }
                }
            ],
            edges: []
        }
        const out = generateExportFlowData(JSON.parse(JSON.stringify(flow)), ['chatOpenAI'])
        expect(out.nodes[0].data.inputs.prompt).toBe(`hello ${marker}`)
        expect(out.nodes[0].data.inputs.config).toEqual({ token: marker })
        expect(out.nodes[0].data.inputs.secretField).toBeUndefined()
        expect(out.nodes[0].data.inputs.upload).toBeUndefined()
        expect(JSON.stringify(out)).toContain(marker)
        expect(JSON.stringify(out)).not.toContain(`sk-${marker}`)
    })

    it('exports only portable Query Lab mapping intent', () => {
        const flow = {
            nodes: [
                {
                    id: 'specialist-1',
                    data: {
                        id: 'specialist-1',
                        name: 'harnessSpecialist',
                        inputParams: [],
                        inputs: { specialistName: 'ZZ-TEST-summary-metrics' },
                        queryLab: {
                            version: 1,
                            bindings: [
                                {
                                    id: 'binding-1',
                                    postgresNodeId: 'pg-1',
                                    mode: 'inherit',
                                    relations: [
                                        { name: 'public.metrics', schema: 'public', relation: 'metrics', kind: 'table', snapshotOid: '77' }
                                    ],
                                    provenance: [
                                        {
                                            name: 'public.metrics',
                                            source: 'assistant',
                                            suggestionId: 'private-result',
                                            catalogFingerprint: 'fingerprint-1'
                                        }
                                    ]
                                }
                            ]
                        },
                        queryLabManaged: { credentialUpdatedDate: 'private-time' }
                    }
                },
                {
                    id: 'pg-1',
                    data: {
                        id: 'pg-1',
                        name: 'postgreSQLMCP',
                        inputParams: [],
                        inputs: { analystRelations: ['public.metrics'], analystDenyAll: false },
                        queryLabManaged: {
                            version: 1,
                            sourceNodeId: 'pg-1',
                            ownerBindings: [{ specialistNodeId: 'specialist-1', bindingId: 'binding-1' }],
                            credentialUpdatedDate: 'private-time',
                            materializedFingerprint: 'private-fingerprint'
                        }
                    }
                }
            ],
            edges: []
        }
        const out = generateExportFlowData(JSON.parse(JSON.stringify(flow)), ['harnessSpecialist', 'postgreSQLMCP'])
        const text = JSON.stringify(out)
        expect(out.nodes[0].data.queryLab.bindings[0].relations[0]).toEqual({
            name: 'public.metrics',
            schema: 'public',
            relation: 'metrics',
            kind: 'table'
        })
        expect(text).not.toContain('private-result')
        expect(text).not.toContain('private-time')
        expect(text).not.toContain('snapshotOid')
        expect(text).not.toContain('fingerprint-1')
        expect(out.nodes[0].data.queryLab.bindings[0].mode).toBe('inherit')
        expect(out.nodes[1].data.queryLabManaged).toBeUndefined()
        expect(text).not.toContain('private-fingerprint')
    })
})

describe('Query Lab portable export', () => {
    test('exported inherit mapping stays portable for draft admission', () => {
        const { generateExportFlowData } = require('./genericHelper')
        const exported = generateExportFlowData({
            nodes: [
                {
                    id: 'pg-1',
                    data: {
                        id: 'pg-1',
                        name: 'postgreSQLMCP',
                        label: 'PG',
                        category: 'Tools',
                        inputParams: [],
                        inputAnchors: [],
                        outputAnchors: [],
                        inputs: { mcpActions: ['query'], analystRelations: ['public.metrics'] },
                        credential: 'cred-1',
                        queryLabManaged: {
                            version: 1,
                            ownerBindings: [{ specialistNodeId: 'specialist-1', bindingId: 'b1' }],
                            sourceNodeId: 'pg-1',
                            materializedFingerprint: 'fp',
                            credentialUpdatedDate: '2026-12-22T00:00:00.000Z'
                        }
                    }
                },
                {
                    id: 'specialist-1',
                    data: {
                        id: 'specialist-1',
                        name: 'harnessSpecialist',
                        label: 'S',
                        category: 'Harness',
                        inputParams: [],
                        inputAnchors: [],
                        outputAnchors: [],
                        inputs: {},
                        queryLab: {
                            version: 1,
                            bindings: [
                                {
                                    id: 'b1',
                                    postgresNodeId: 'pg-1',
                                    mode: 'inherit',
                                    relations: [{ name: 'public.metrics', schema: 'public', relation: 'metrics', kind: 'table' }],
                                    provenance: [{ name: 'public.metrics', source: 'manual', catalogFingerprint: 'c1' }]
                                }
                            ]
                        }
                    }
                }
            ],
            edges: [{ id: 'e1', source: 'pg-1', target: 'specialist-1' }]
        })
        const specialist = exported.nodes.find((node) => node.data.name === 'harnessSpecialist')
        const pg = exported.nodes.find((node) => node.data.name === 'postgreSQLMCP')
        expect(specialist.data.queryLab.bindings[0].mode).toBe('inherit')
        expect(specialist.data.queryLab.bindings[0].provenance).toEqual([])
        expect(pg.data.queryLabManaged).toBeUndefined()
    })
})
