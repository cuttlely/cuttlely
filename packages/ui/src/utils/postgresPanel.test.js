import {
    actionText,
    canvasInputParams,
    datasetGate,
    datasetSwitchLocked,
    POSTGRES_GROUPS,
    displayParam,
    isPostgresPanel,
    postgresGroups,
    selectedRelationCount,
    setCount,
    withActionText
} from './postgresPanel'
import { CREDENTIAL_INPUT } from './canvasSave'

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/api/nodes', () => ({ __esModule: true, default: { executeNodeLoadMethod: jest.fn() } }))

// Field names as the Postgres (MCP) node defines them. Labels and values are made up.
const params = () => [
    { name: 'credential', label: 'Connect Credential', type: 'credential' },
    { name: 'mcpActions', label: 'Available Actions', type: 'asyncMultiOptions' },
    { name: 'analystRelations', label: 'Tables and views', type: 'asyncMultiOptions' },
    { name: 'analystRules', label: 'Rules', type: 'string' },
    { name: 'analystAllowedFunctions', label: 'Allowed functions', type: 'string', additionalParams: true },
    { name: 'analystRowCap', label: 'Row cap', type: 'number', additionalParams: true },
    { name: 'analystTimeoutSeconds', label: 'Query timeout (seconds)', type: 'number', additionalParams: true },
    { name: 'allowPinDefinitions', label: 'Expose pinned SQL definitions', type: 'boolean', additionalParams: true },
    { name: 'pinnedQueries', label: 'Pinned queries', type: 'json', additionalParams: true },
    { name: 'zzFutureField', label: 'Future field', type: 'string' }
]

describe('Postgres (MCP) panel groups', () => {
    it('applies only to the Postgres tool', () => {
        expect(isPostgresPanel({ name: 'postgreSQLMCP' })).toBe(true)
        expect(isPostgresPanel({ name: 'githubMCP' })).toBe(false)
    })

    it('groups every field once, folds Advanced, and puts unknown fields under Advanced', () => {
        const data = { name: 'postgreSQLMCP', inputParams: params(), inputs: {} }
        const groups = postgresGroups(data)
        expect(groups.map((group) => group.title)).toEqual(['Data source', 'What it can see', 'Model', 'Advanced'])
        expect(POSTGRES_GROUPS.filter((group) => group.collapsed).map((group) => group.title)).toEqual(['Advanced'])
        expect(POSTGRES_GROUPS[3].fields).toEqual([
            'analystRowCap',
            'analystTimeoutSeconds',
            'analystAllowedFunctions',
            'allowPinDefinitions'
        ])
        const names = groups.flatMap((group) => group.fields.map((field) => field.name))
        expect(names.sort()).toEqual(
            params()
                .map((param) => param.name)
                .filter((name) => name !== 'pinnedQueries')
                .sort()
        )
        expect(groups[3].fields.map((field) => field.name)).toContain('zzFutureField')
    })

    it('shows friendlier labels and placeholders on copies, never on the saved fields', () => {
        const data = { name: 'postgreSQLMCP', inputParams: params(), inputs: {} }
        const before = JSON.stringify(data)
        const groups = postgresGroups(data)
        const all = Object.fromEntries(groups.flatMap((group) => group.fields).map((field) => [field.name, field]))
        expect(all.credential.label).toBe('Database connection')
        expect(all.mcpActions.label).toBe('Tools it can use')
        expect(all.analystRules.label).toBe('Notes for the analyst')
        expect(all.analystRowCap.label).toBe('Most rows per query')
        expect(all.analystRowCap.placeholder).toBe('Server limit (100 by default)')
        expect(all.analystTimeoutSeconds.placeholder).toBe('Server limit (15 by default)')
        expect(all.allowPinDefinitions.label).toBe('Let the analyst read saved query SQL')
        expect(all.analystRowCap.description).toContain('Saved as "Row cap".')
        expect(JSON.stringify(data)).toBe(before)
        expect(displayParam(data.inputParams[9])).toBe(data.inputParams[9])
    })

    it('hides the table picker only when asked, as in sandbox mode', () => {
        const data = { name: 'postgreSQLMCP', inputParams: params(), inputs: {} }
        const see = (opts) => postgresGroups(data, opts)[1].fields.map((field) => field.name)
        expect(see()).toContain('analystRelations')
        expect(see({ hide: ['analystRelations'] })).not.toContain('analystRelations')
    })

    it('counts the fields set in a folded group', () => {
        const data = { name: 'postgreSQLMCP', inputParams: params(), inputs: { analystRowCap: 50, analystTimeoutSeconds: '' } }
        expect(setCount(postgresGroups(data)[3], data.inputs)).toBe(1)
    })
})

describe('Postgres tool action text', () => {
    it('tool text follows the mode', () => {
        const query = { name: 'query', label: 'QUERY', description: 'Raw instructions' }
        expect(actionText('sandbox')(query)).toEqual({
            label: 'Run SQL in the practice store (QUERY)',
            description:
                "Lets the agent run SQL in this server's practice store. It can create and change tables there. It cannot reach your own database."
        })
        expect(actionText('sandbox')(query).description).not.toContain('read-only')
        expect(actionText('readonly')(query)).toEqual({
            label: 'Run SQL queries (QUERY)',
            description:
                'Lets the agent run read-only SQL. With tables ticked under Tables and views it can read only those; with none ticked it can read every table this database login can read.'
        })
        for (const mode of ['unknown', 'invalid', 'unavailable', undefined]) {
            expect(actionText(mode)(query)).toEqual({
                label: 'Run SQL queries (QUERY)',
                description: 'Lets the agent run SQL where this tool is connected. The Data source note shows where queries go.'
            })
            expect(actionText(mode)(query).description).not.toMatch(/read-only|create and change tables/)
        }
        for (const mode of ['sandbox', 'readonly', 'unknown', 'invalid', 'unavailable']) {
            expect(actionText(mode)({ name: 'pin_definition' })).toEqual({
                label: 'Read saved query SQL (PIN_DEFINITION)',
                description: 'Lets the agent look at the SQL of saved, tested queries.'
            })
            const error = { name: 'error', label: 'Could not list tools', description: 'Server detail' }
            expect(actionText(mode)(error)).toMatchObject({ label: error.label, description: error.description })
            expect(actionText(mode)({ name: 'future', label: 'FUTURE', description: 'Raw instructions' })).toEqual({
                label: 'FUTURE',
                description: 'Extra query tool.'
            })
        }
        expect(query).toEqual({ name: 'query', label: 'QUERY', description: 'Raw instructions' })
    })

    it('adds optionText only to a copy of the actions parameter', () => {
        const param = { name: 'mcpActions', label: 'Available actions', options: [] }
        const copy = withActionText(param, 'sandbox')
        expect(copy).not.toBe(param)
        expect(copy.options).toBe(param.options)
        expect(copy.optionText({ name: 'query' }).description).toContain('create and change tables')
        expect(param.optionText).toBeUndefined()
        const other = { name: 'analystRelations' }
        expect(withActionText(other, 'sandbox')).toBe(other)
    })
})

describe('dataset readiness', () => {
    it.each([
        [undefined, 0],
        [null, 0],
        ['', 0],
        [[], 0],
        [['demo.sales', '', null, 'demo.orders', '  '], 2],
        ['["demo.sales", "", "demo.orders"]', 2],
        ['demo.sales, ,demo.orders', 2],
        ['{}', 0],
        ['null', 0]
    ])('counts selected relations in %p', (raw, expected) => {
        expect(selectedRelationCount(raw)).toBe(expected)
    })

    it('datasetGate lists what is missing, never changes inputs', () => {
        const examples = [
            [{ inputs: {} }, { ready: false, missing: ['connection', 'tables'] }],
            [
                { credential: 'demo-connection', inputs: { analystRelations: [] } },
                { ready: false, missing: ['tables'] }
            ],
            [{ inputs: { analystRelations: ['demo.sales'] } }, { ready: false, missing: ['connection'] }],
            [
                { credential: 'demo-connection', inputs: { analystRelations: ['demo.sales', 'demo.orders'] } },
                { ready: true, missing: [] }
            ],
            [{ inputs: { [CREDENTIAL_INPUT]: 'picked', analystRelations: '["demo.sales", "demo.orders"]' } }, { ready: true, missing: [] }]
        ]
        for (const [data, expected] of examples) {
            const before = JSON.parse(JSON.stringify(data))
            expect(datasetGate(data)).toEqual(expected)
            expect(data).toEqual(before)
        }
        expect(datasetGate()).toEqual({ ready: false, missing: ['connection', 'tables'] })
    })

    it('block all tables is never ready', () => {
        for (const relations of [undefined, [], ['demo.sales', 'demo.orders']]) {
            const data = { credential: 'demo-connection', inputs: { analystDenyAll: true, analystRelations: relations } }
            expect(datasetGate(data)).toEqual({ ready: false, missing: ['blocked'] })
            expect(datasetSwitchLocked({ name: 'allowDashflowDatasets' }, data)).toBe(true)
            const approved = { ...data, inputs: { ...data.inputs, allowDashflowDatasets: true } }
            expect(datasetGate(approved).ready).toBe(false)
            expect(datasetSwitchLocked({ name: 'allowDashflowDatasets' }, approved)).toBe(false)
        }
        expect(datasetGate({ inputs: { analystDenyAll: true } })).toEqual({ ready: false, missing: ['connection', 'blocked'] })
    })

    it('locks only an unapproved dataset switch until ready', () => {
        const toggle = { name: 'allowDashflowDatasets' }
        expect(datasetSwitchLocked(toggle, { inputs: { allowDashflowDatasets: false } })).toBe(true)
        expect(datasetSwitchLocked(toggle, { inputs: { allowDashflowDatasets: 'true' } })).toBe(true)
        expect(datasetSwitchLocked(toggle, { inputs: { allowDashflowDatasets: true } })).toBe(false)
        expect(datasetSwitchLocked(toggle, { credential: 'demo', inputs: { analystRelations: ['demo.sales'] } })).toBe(false)
        expect(datasetSwitchLocked({ name: 'mcpActions' }, { inputs: {} })).toBe(false)
    })
})

describe('team dataset approval in a saved Postgres tool', () => {
    const toggle = { name: 'allowDashflowDatasets', type: 'boolean', label: 'Allow team SQL datasets in Dashflows', default: false }
    const catalog = [{ name: 'postgreSQLMCP', version: 1.5, inputs: [toggle] }]
    const saved = () => ({
        id: 'pg_1',
        name: 'postgreSQLMCP',
        version: 1.5,
        inputParams: params(),
        inputs: { analystRelations: ['demo.sales'] }
    })
    it('shows the missing grant next to the table picker even at the same version, without changing the flow', () => {
        const data = saved()
        const before = JSON.stringify(data)
        const fields = postgresGroups(data, { catalog })[1].fields
        expect(fields[fields.findIndex((p) => p.name === 'analystRelations') + 1]).toEqual({
            ...toggle,
            id: 'pg_1-input-allowDashflowDatasets-boolean'
        })
        expect(JSON.stringify(data)).toBe(before)
    })
})

it('leaves unsupported, explicitly hidden and already saved permissions alone in either editor', () => {
    const field = { name: 'allowDashflowDatasets', type: 'boolean', label: 'Allow team SQL datasets in Dashflows' }
    const catalog = [{ name: 'postgreSQLMCP', inputs: [field] }]
    const data = { id: 'demo', name: 'postgreSQLMCP', inputParams: [], inputs: { allowDashflowDatasets: false } }
    expect(canvasInputParams(data, [])).toEqual([])
    expect(canvasInputParams({ ...data, name: 'other' }, catalog)).toEqual([])
    expect(canvasInputParams({ ...data, inputParams: [field] }, catalog)).toHaveLength(1)
    expect(postgresGroups({ ...data, inputParams: [{ ...field, hidden: true }] }, { catalog }).flatMap((g) => g.fields)).toEqual([])
    expect(canvasInputParams(data, catalog)[0].default).toBe(false)
    expect(data.inputs.allowDashflowDatasets).toBe(false)
})
