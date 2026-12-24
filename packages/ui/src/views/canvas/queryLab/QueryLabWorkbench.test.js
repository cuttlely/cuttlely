/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
jest.mock('@mui/material/useMediaQuery', () => () => false)
jest.mock('@/api/queryLab', () => ({
    __esModule: true,
    default: {
        fetchCatalog: jest.fn(),
        fetchRelationDetail: jest.fn(),
        requestSuggestions: jest.fn(),
        previewSync: jest.fn(),
        saveConfig: jest.fn(),
        testConfig: jest.fn(),
        getFeatures: jest.fn(async () => ({ data: { revision: 0, contractEnabled: false, contractsEffective: false } })),
        saveFeatures: jest.fn(),
        getContract: jest.fn(),
        validateContract: jest.fn(),
        saveContractDraft: jest.fn(),
        proposeContract: jest.fn(),
        approveContract: jest.fn(),
        deactivateContract: jest.fn()
    },
    normalizeQueryLabError: (e) => ({
        status: e?.response?.status ?? null,
        code: e?.response?.data?.code || 'QL_REQUEST_FAILED',
        message: e?.response?.data?.message || 'Request failed',
        requestId: null,
        retryable: false,
        retryAfterSeconds: null,
        fields: []
    })
}))

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import queryLabApi from '@/api/queryLab'
import QueryLabModeSwitch from './QueryLabModeSwitch'
import QueryLabWorkbench from './QueryLabWorkbench'

const theme = createTheme()

const flush = () =>
    act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })
const byTestId = (rootEl, id) =>
    Array.from(rootEl.querySelectorAll('[data-testid]')).find((el) => el.getAttribute('data-testid') === id) || null

const sampleCatalog = {
    catalogId: 'cat-1',
    catalogFingerprint: 'fp-1',
    fetchedAt: '2026-12-22T01:00:00Z',
    expiresAt: '2026-12-22T01:15:00Z',
    schemas: [{ name: 'analytics', relationCount: 3 }],
    relations: [
        {
            name: '"analytics"."fact_orders"',
            schema: 'analytics',
            relation: 'fact_orders',
            kind: 'table',
            isPartition: false,
            comment: 'Orders fact table',
            commentTruncated: false,
            estimatedRows: 12000,
            estimateSource: 'pg_class.reltuples',
            columnCount: 5
        },
        {
            name: '"analytics"."mv_monthly_summary"',
            schema: 'analytics',
            relation: 'mv_monthly_summary',
            kind: 'materialized_view',
            isPartition: false,
            comment: 'Monthly rollup materialized view',
            commentTruncated: false,
            estimatedRows: 48,
            estimateSource: 'pg_class.reltuples',
            columnCount: 4
        },
        {
            name: '"analytics"."v_risk_events"',
            schema: 'analytics',
            relation: 'v_risk_events',
            kind: 'view',
            isPartition: false,
            comment: 'Risk events view',
            commentTruncated: false,
            estimatedRows: null,
            estimateSource: null,
            columnCount: 3
        }
    ],
    nextCursor: null,
    complete: true
}

const makeNodesAndEdges = ({ shared = false, sharedPins = [], multiConn = false } = {}) => {
    const pg1 = {
        id: 'pg_1',
        position: { x: 0, y: 0 },
        data: {
            id: 'pg_1',
            name: 'postgreSQLMCP',
            label: 'Analytics DB',
            credential: 'cred-pg-1',
            inputs: {
                analystRelations: [],
                ...(sharedPins.length ? { pinnedQueries: sharedPins } : {})
            }
        }
    }
    const pg2 = {
        id: 'pg_2',
        position: { x: 0, y: 120 },
        data: {
            id: 'pg_2',
            name: 'postgreSQLMCP',
            label: 'Archive DB',
            credential: 'cred-pg-2',
            inputs: { analystRelations: [] }
        }
    }
    const sp1 = {
        id: 'sp_1',
        position: { x: 300, y: 0 },
        data: {
            id: 'sp_1',
            name: 'harnessSpecialist',
            label: 'Summary Metrics',
            inputs: { specialistName: 'ZZ-TEST-summary-metrics', routingSummary: 'Monthly totals' }
        }
    }
    const sp2 = {
        id: 'sp_2',
        position: { x: 300, y: 120 },
        data: {
            id: 'sp_2',
            name: 'harnessSpecialist',
            label: 'Detail Risk',
            inputs: { specialistName: 'ZZ-TEST-detail-risk', routingSummary: 'Risk detail' }
        }
    }

    if (multiConn) {
        return {
            nodes: [pg1, pg2, sp1],
            edges: [
                { id: 'e1', source: 'pg_1', target: 'sp_1' },
                { id: 'e2', source: 'pg_2', target: 'sp_1' }
            ]
        }
    }
    if (shared) {
        return {
            nodes: [pg1, sp1, sp2],
            edges: [
                { id: 'e1', source: 'pg_1', target: 'sp_1' },
                { id: 'e2', source: 'pg_1', target: 'sp_2' }
            ]
        }
    }
    return {
        nodes: [pg1, sp1],
        edges: [{ id: 'e1', source: 'pg_1', target: 'sp_1' }]
    }
}

describe('QueryLabModeSwitch & QueryLabWorkbench UI', () => {
    let container
    let root

    beforeEach(() => {
        jest.clearAllMocks()
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        queryLabApi.fetchCatalog.mockResolvedValue({ data: sampleCatalog })
        queryLabApi.previewSync.mockImplementation((_chatflowId, payload) => {
            const parsed = JSON.parse(payload.canvas.flowData)
            const spNodes = (parsed.nodes || []).filter((n) => n?.data?.name === 'harnessSpecialist')
            const changes = []
            const splits = []
            const pgToSps = new Map()
            for (const edge of parsed.edges || []) {
                if (!pgToSps.has(edge.source)) pgToSps.set(edge.source, [])
                pgToSps.get(edge.source).push(edge.target)
            }
            for (const sp of spNodes) {
                for (const b of sp?.data?.queryLab?.bindings || []) {
                    if (b.mode !== 'inherit') continue
                    const consumers = pgToSps.get(b.postgresNodeId) || []
                    const relations = (b.relations || []).map((r) => r.name)
                    if (consumers.length > 1) {
                        const newNodeId = b.postgresNodeId + '_ql_split'
                        splits.push({
                            sourceNodeId: b.postgresNodeId,
                            newNodeId,
                            consumerSpecialistNodeIds: [sp.id]
                        })
                        changes.push({
                            nodeId: newNodeId,
                            sourceNodeId: b.postgresNodeId,
                            ownerBindings: [{ specialistNodeId: sp.id, bindingId: b.id }],
                            before: { relations: [], denyAll: false },
                            after: { relations, denyAll: relations.length === 0 },
                            invalidatePinIds: [],
                            materializedFingerprint: 'srv-fp-1',
                            credentialUpdatedDate: '2026-12-22T01:00:00.000Z'
                        })
                    } else {
                        changes.push({
                            nodeId: b.postgresNodeId,
                            sourceNodeId: b.postgresNodeId,
                            ownerBindings: [{ specialistNodeId: sp.id, bindingId: b.id }],
                            before: { relations: [], denyAll: false },
                            after: { relations, denyAll: relations.length === 0 },
                            invalidatePinIds: [],
                            materializedFingerprint: 'srv-fp-1',
                            credentialUpdatedDate: '2026-12-22T01:00:00.000Z'
                        })
                    }
                }
            }
            return Promise.resolve({
                data: {
                    plan: {
                        inputRevision: 'srv-1',
                        blockers: [],
                        splits,
                        changes
                    },
                    verifiedRelations: changes.reduce((sum, c) => sum + c.after.relations.length, 0),
                    affectedPins: 0
                }
            })
        })
        queryLabApi.fetchRelationDetail.mockResolvedValue({
            data: {
                catalogId: 'cat-1',
                relation: sampleCatalog.relations[1],
                columns: [
                    { name: 'month_start', ordinal: 1, type: 'date', nullable: false, comment: 'Reporting month', commentTruncated: false }
                ],
                primaryKey: ['month_start'],
                uniqueKeys: [],
                foreignKeys: [],
                nextColumnCursor: null
            }
        })
        queryLabApi.requestSuggestions.mockResolvedValue({
            data: {
                suggestionId: 'sug-1',
                catalogId: 'cat-1',
                catalogFingerprint: 'fp-1',
                configRevision: 1,
                inputRevision: 'rev-1',
                suggestions: [
                    {
                        relation: {
                            name: '"analytics"."mv_monthly_summary"',
                            schema: 'analytics',
                            relation: 'mv_monthly_summary',
                            kind: 'materialized_view'
                        },
                        rationale: 'Contains monthly aggregated totals.',
                        confidence: 0.92,
                        citations: [{ relation: '"analytics"."mv_monthly_summary"', columns: ['month_start'] }]
                    }
                ],
                rejected: [],
                starterQuestions: ['What were the monthly totals for Q4?'],
                model: { provider: 'chatOpenAI', model: 'gpt-4o-mini' },
                usage: { inputTokens: 120, outputTokens: 45, estimatedInputTokens: 115 },
                catalogCoverage: { candidates: 3, total: 3, omitted: 0 },
                warnings: []
            }
        })
    })

    afterEach(() => {
        act(() => {
            root.unmount()
        })
        container.remove()
    })

    test('QueryLabModeSwitch renders nothing when visible=false and shows the Query Lab tab when visible=true', () => {
        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabModeSwitch, { visible: false, mode: 'canvas' })))
        })
        expect(container.querySelector('[data-testid="query-lab-mode-switch"]')).toBeNull()

        const onChange = jest.fn()
        act(() => {
            root.render(
                createElement(ThemeProvider, { theme }, createElement(QueryLabModeSwitch, { visible: true, mode: 'canvas', onChange }))
            )
        })
        const qlTab = container.querySelector('[data-testid="mode-tab-query-lab"]')
        expect(qlTab).not.toBeNull()
        expect(qlTab.textContent).toBe('Query Lab')
        act(() => {
            qlTab.click()
        })
        expect(onChange).toHaveBeenCalledWith('queryLab')
    })

    test.each([
        ['snowflakeQueryLab', 'Snowflake', 'ANALYTICS', 'ORDERS'],
        ['bigqueryQueryLab', 'BigQuery', 'sales', 'orders'],
        ['databricksQueryLab', 'Databricks', 'sales', 'orders'],
        ['salesforceQueryLab', 'Salesforce', 'sfdc', 'Account']
    ])('%s shows scoped catalog choices and applies a reviewed mapping', async (tool, label, schema, relation) => {
        const { nodes, edges } = makeNodesAndEdges()
        const name = `${schema}.${relation}`
        const connection = nodes[0].data
        connection.name = tool
        delete connection.label
        connection.credential = 'remote-credential'
        connection.inputs = { mcpActions: ['query'], analystRelations: ['unreviewed'] }
        queryLabApi.fetchCatalog.mockResolvedValue({
            data: {
                ...sampleCatalog,
                schemas: [{ name: schema, relationCount: 1 }],
                relations: [{ ...sampleCatalog.relations[0], name, schema, relation }]
            }
        })
        const onApplyGraphUpdate = jest.fn()
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-1', name: 'ZZ-TEST-harness', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: { version: 1, enabled: true, revision: 1 },
                        nodes,
                        edges,
                        onApplyGraphUpdate
                    })
                )
            )
        })
        await flush()
        expect(byTestId(container, 'ql-connection-pg_1').textContent).toContain(label)
        expect(byTestId(container, 'ql-unrestricted-manual-notice')).toBeNull()
        expect(byTestId(container, 'ql-scope-required')).not.toBeNull()
        expect(queryLabApi.fetchCatalog.mock.calls[0][1]).toMatchObject({ nodeId: 'pg_1', credentialId: 'remote-credential' })
        act(() => {
            byTestId(container, `ql-relation-checkbox-${name}`).querySelector('input').click()
        })
        act(() => {
            byTestId(container, 'ql-preview-sync').click()
        })
        await flush()
        await flush()
        expect(onApplyGraphUpdate).not.toHaveBeenCalled()
        act(() => {
            byTestId(container, 'ql-apply-mapping-changes').click()
        })
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
        expect(container.querySelector('[data-testid="ql-applied-needs-save"]')).not.toBeNull()
        expect(byTestId(container, 'ql-workbench-status').textContent).toMatch(/Save the harness/)
        expect(byTestId(container, 'ql-workbench-status').textContent).toMatch(/Live uses the saved tables/)
        expect(byTestId(container, 'ql-workbench-status').textContent).not.toMatch(/Dashflows/)
        expect(container.textContent).not.toContain('Live and Dashflows use the saved tables')
        const updated = onApplyGraphUpdate.mock.calls[0][0].nodes
        expect(updated[0].data).toMatchObject({
            name: tool,
            credential: 'remote-credential',
            queryLabManaged: { version: 1, materializedFingerprint: 'srv-fp-1', credentialUpdatedDate: '2026-12-22T01:00:00.000Z' },
            inputs: { analystRelations: [name], mcpActions: ['query'] }
        })
        expect(updated[1].data.queryLab.bindings[0]).toMatchObject({
            mode: 'inherit',
            postgresNodeId: 'pg_1',
            relations: [{ name, schema, relation }]
        })
    })

    test.each([
        ['salesforceQueryLab', 'soql', 'sfdc', 'Opportunity'],
        ['snowflakeQueryLab', 'snowflake', 'SALES', 'ORDERS'],
        ['bigqueryQueryLab', 'bigquery', 'sales', 'orders'],
        ['databricksQueryLab', 'databricks', 'sales', 'orders']
    ])(
        'uses the selected specialist and %s relation after saving a draft without changing Live',
        async (tool, dialect, schema, relation) => {
            const { nodes, edges } = makeNodesAndEdges({ shared: true })
            const name = schema + '.' + relation
            nodes.push({ id: 'remote', data: { name: tool, credential: 'remote-credential', inputs: { mcpActions: ['query'] } } })
            edges[1].source = 'remote'
            queryLabApi.fetchCatalog.mockImplementation(async (_id, body) => ({
                data:
                    body.nodeId !== 'remote'
                        ? sampleCatalog
                        : {
                              ...sampleCatalog,
                              catalogId: 'remote-catalog',
                              schemas: [{ name: schema, relationCount: 1 }],
                              relations: [{ ...sampleCatalog.relations[0], name, schema, relation }]
                          }
            }))
            const features = { data: { revision: 1, contractsEffective: true, contractEnabled: true } }
            queryLabApi.getFeatures.mockResolvedValueOnce(features).mockResolvedValueOnce(features)
            queryLabApi.getContract
                .mockResolvedValueOnce({ data: { draftRevision: 1, connectionDialects: { pg_1: 'postgres' } } })
                .mockResolvedValueOnce({ data: { draftRevision: 2, connectionDialects: { pg_1: 'postgres', remote: dialect } } })
            const renderWorkbench = async (hash) => {
                await act(async () =>
                    root.render(
                        createElement(
                            ThemeProvider,
                            { theme },
                            createElement(QueryLabWorkbench, {
                                chatflow: { id: 'cf-1', updatedDate: '2026-12-22T01:00:00Z' },
                                queryLabSettings: { version: 1, enabled: true, revision: 1 },
                                draftStatus: { draft: { hash } },
                                nodes,
                                edges
                            })
                        )
                    )
                )
                await flush()
            }
            await renderWorkbench('before')
            await act(async () => byTestId(container, 'ql-specialist-sp_2').click())
            await flush()
            await act(async () =>
                byTestId(container, 'ql-relation-checkbox-' + name)
                    .querySelector('input')
                    .click()
            )
            await renderWorkbench('after')
            expect(queryLabApi.getContract).toHaveBeenCalledTimes(2)
            await act(async () =>
                Array.from(container.querySelectorAll('button'))
                    .find((el) => el.textContent === 'Add metric')
                    .click()
            )
            queryLabApi.validateContract.mockResolvedValue({ data: {} })
            await act(async () => byTestId(container, 'ql-contract-validate').click())
            expect(queryLabApi.validateContract.mock.calls[0][1].content.metrics).toMatchObject([
                {
                    connectionAlias: 'remote',
                    dialect,
                    specialistIds: ['sp_2'],
                    relations: [{ catalog: null, schema, name: relation }]
                }
            ])
        }
    )

    test('loads catalog, inspects materialized view columns, runs assistant suggestions, applies, and saves harness', async () => {
        const { nodes, edges } = makeNodesAndEdges()
        const onApplyGraphUpdate = jest.fn()
        const onSaveHarness = jest.fn(() => Promise.resolve())

        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-1', name: 'ZZ-TEST-harness', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: {
                            version: 1,
                            enabled: true,
                            revision: 1,
                            llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'cred-llm', temperature: 0 }
                        },
                        nodes,
                        edges,
                        credentialsById: { 'cred-pg-1': { name: 'Read-only Analytics' } },
                        onApplyGraphUpdate,
                        onSaveHarness
                    })
                )
            )
        })
        await flush()

        expect(container.textContent).not.toContain('Beta')
        expect(container.textContent).toContain('ZZ-TEST-summary-metrics')
        expect(container.textContent).toContain('"analytics"."mv_monthly_summary"')
        expect(container.textContent).toContain('Materialized View')

        // Click materialized view row to inspect columns
        const mvRow = byTestId(container, 'ql-relation-row-"analytics"."mv_monthly_summary"')
        act(() => {
            mvRow.click()
        })
        await flush()
        expect(queryLabApi.fetchRelationDetail).toHaveBeenCalled()
        expect(container.querySelector('[data-testid="ql-relation-inspector"]').textContent).toContain('month_start')

        // Request role suggestions -> proposals start unchecked -> select & apply to local checkboxes
        const roleBtn = container.querySelector('[data-testid="ql-suggest-role-btn"]')
        act(() => {
            roleBtn.click()
        })
        await flush()
        expect(queryLabApi.requestSuggestions).toHaveBeenCalled()
        expect(onApplyGraphUpdate).not.toHaveBeenCalled()

        const selectSuggested = container.querySelector('[data-testid="ql-select-suggested-btn"]')
        act(() => {
            selectSuggested.click()
        })
        const reviewBtn = container.querySelector('[data-testid="ql-apply-proposals-review-btn"]')
        act(() => {
            reviewBtn.click()
        })
        const confirmLocal = container.querySelector('[data-testid="ql-confirm-apply-proposals"]')
        act(() => {
            confirmLocal.click()
        })

        // Apply stays disabled until Preview sync returns an authoritative server plan
        const applyBtn = container.querySelector('[data-testid="ql-apply-mapping-changes"]')
        expect(applyBtn.disabled).toBe(true)

        const previewBtn = container.querySelector('[data-testid="ql-preview-sync"]')
        expect(previewBtn).not.toBeNull()
        act(() => {
            previewBtn.click()
        })
        await flush()
        await flush()
        expect(queryLabApi.previewSync).toHaveBeenCalledTimes(1)
        expect(applyBtn.disabled).toBe(false)
        act(() => {
            applyBtn.click()
        })
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
        expect(container.querySelector('[data-testid="ql-applied-needs-save"]')).not.toBeNull()
        expect(byTestId(container, 'ql-workbench-status').textContent).toMatch(/Save the harness/)
        expect(byTestId(container, 'ql-workbench-status').textContent).toMatch(/Live uses the saved tables/)
        expect(byTestId(container, 'ql-workbench-status').textContent).toMatch(/eligible PostgreSQL source after team-dataset approval/)
        expect(container.textContent).not.toContain('Live and Dashflows use the saved tables')

        const saveBtn = container.querySelector('[data-testid="ql-save-harness"]')
        await act(async () => {
            saveBtn.click()
        })
        expect(onSaveHarness).toHaveBeenCalledTimes(1)
    })

    test('surfaces 409 SHARED_NODE_HAS_PINS refusal and disables Apply on shared node with pins', async () => {
        const { nodes, edges } = makeNodesAndEdges({
            shared: true,
            sharedPins: [{ id: 'p1', name: 'monthly_total', sql: 'SELECT 1' }]
        })
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-2', name: 'ZZ-TEST-shared-pins', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: {
                            version: 1,
                            enabled: true,
                            revision: 1,
                            llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'c1', temperature: 0 }
                        },
                        nodes,
                        edges
                    })
                )
            )
        })
        await flush()

        // Check a relation on sp_1 while sp_2 stays unmanaged -> triggers SHARED_NODE_HAS_PINS
        const cb = byTestId(container, 'ql-relation-checkbox-"analytics"."fact_orders"').querySelector('input')
        act(() => {
            cb.click()
        })
        expect(container.querySelector('[data-testid="ql-shared-node-has-pins-alert"]')).not.toBeNull()
        expect(container.querySelector('[data-testid="ql-apply-mapping-changes"]').disabled).toBe(true)
    })

    test('surfaces Split by scope confirmation for pin-free shared node and blocks QL_MULTIPLE_POSTGRES_CONNECTIONS', async () => {
        const { nodes, edges } = makeNodesAndEdges({ shared: true })
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-3', name: 'ZZ-TEST-split', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: {
                            version: 1,
                            enabled: true,
                            revision: 1,
                            llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'c1', temperature: 0 }
                        },
                        nodes,
                        edges
                    })
                )
            )
        })
        await flush()

        const cb = byTestId(container, 'ql-relation-checkbox-"analytics"."fact_orders"').querySelector('input')
        act(() => {
            cb.click()
        })
        expect(container.querySelector('[data-testid="ql-split-by-scope-review"]')).not.toBeNull()
        expect(container.querySelector('[data-testid="ql-apply-mapping-changes"]').disabled).toBe(true)

        const previewBtn = container.querySelector('[data-testid="ql-preview-sync"]')
        expect(previewBtn).not.toBeNull()
        act(() => {
            previewBtn.click()
        })
        await flush()
        await flush()
        expect(queryLabApi.previewSync).toHaveBeenCalled()

        const confirmSplit = container.querySelector('[data-testid="ql-confirm-split-by-scope"] input')
        act(() => {
            confirmSplit.click()
        })
        expect(container.querySelector('[data-testid="ql-apply-mapping-changes"]').disabled).toBe(false)

        // Now render multi-connection topology
        const multi = makeNodesAndEdges({ multiConn: true })
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-4', name: 'ZZ-TEST-multi', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: {
                            version: 1,
                            enabled: true,
                            revision: 1,
                            llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'c1', temperature: 0 }
                        },
                        nodes: multi.nodes,
                        edges: multi.edges
                    })
                )
            )
        })
        await flush()
        expect(container.querySelector('[data-testid="ql-multiple-connections-alert"]')).not.toBeNull()
        expect(container.querySelector('[data-testid="ql-multi-conn-blocker-alert"]')).not.toBeNull()
    })

    test('says a specialist is required and offers to add one without creating it silently', async () => {
        const onAddSpecialist = jest.fn()
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-empty', name: 'ZZ-TEST-empty', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: { version: 1, enabled: true, revision: 1, catalogOnly: true },
                        nodes: [],
                        edges: [],
                        onAddSpecialist
                    })
                )
            )
        })
        await flush()
        expect(container.querySelector('[data-testid="ql-ordered-path"]').textContent).toBe(
            'Choose a specialist, pick the tables it may read, preview, apply, save, then publish.'
        )
        expect(container.textContent).toMatch(/Query Lab needs a specialist/)
        expect(container.textContent).toMatch(/does not create a specialist unless you ask/)
        expect(onAddSpecialist).not.toHaveBeenCalled()
        act(() => {
            byTestId(container, 'ql-add-specialist').click()
        })
        expect(onAddSpecialist).toHaveBeenCalledTimes(1)
        expect(container.querySelector('[data-testid="ql-mapping-scope-explain"]').textContent).toMatch(/Mapping is the list of tables/)
        expect(container.querySelector('[data-testid="ql-contract-explain"]').textContent).toMatch(/does not grant table access/)
    })

    test('does not treat an unrestricted manual connection as an empty deny-all scope', async () => {
        const { nodes, edges } = makeNodesAndEdges()
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-1', name: 'ZZ-TEST-harness', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: { version: 1, enabled: true, revision: 1, catalogOnly: true },
                        nodes,
                        edges
                    })
                )
            )
        })
        await flush()
        expect(byTestId(container, 'ql-unrestricted-manual-notice')).not.toBeNull()
        expect(container.querySelector('[data-testid="ql-mapping-scope-explain"]').textContent).toMatch(
            /older unrestricted connection with no checked tables can still read every readable table/
        )
        expect(container.querySelector('[data-testid="ql-mapping-scope-explain"]').textContent).not.toMatch(
            /An empty scope means that specialist may read nothing/
        )
    })

    test('explains Inherited and keeps preview, apply, then save in that order', async () => {
        const relation = '"analytics"."fact_orders"'
        const nodes = [
            {
                id: 'pg_1',
                position: { x: 0, y: 0 },
                data: {
                    id: 'pg_1',
                    name: 'postgreSQLMCP',
                    label: 'Analytics DB',
                    credential: 'cred-pg-1',
                    queryLabManaged: { version: 1 },
                    inputs: { analystRelations: [relation] }
                }
            },
            {
                id: 'sp_1',
                position: { x: 300, y: 0 },
                data: {
                    id: 'sp_1',
                    name: 'harnessSpecialist',
                    label: 'Summary Metrics',
                    inputs: { specialistName: 'ZZ-TEST-summary-metrics' },
                    queryLab: {
                        version: 1,
                        bindings: [
                            {
                                id: 'b1',
                                mode: 'inherit',
                                postgresNodeId: 'pg_1',
                                relations: [{ name: relation, schema: 'analytics', relation: 'fact_orders' }]
                            }
                        ]
                    }
                }
            }
        ]
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-1', name: 'ZZ-TEST-harness', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: { version: 1, enabled: true, revision: 1, catalogOnly: true },
                        nodes,
                        edges: [{ id: 'e1', source: 'pg_1', target: 'sp_1' }],
                        draftStatus: { draft: { hash: 'draft-1' } }
                    })
                )
            )
        })
        await flush()
        expect(container.querySelector('[data-testid="ql-inherited-explain"]').textContent).toMatch(/Inherited means/)
        expect(container.querySelector('[data-testid="ql-checked-tables-explain"]').textContent).toMatch(
            /checked tables are what this specialist may read/
        )
        const buttons = [...container.querySelectorAll('[data-testid="ql-sync-preview"] button')].map((button) => button.textContent)
        expect(buttons.indexOf('1. Preview sync')).toBeGreaterThan(-1)
        expect(buttons.indexOf('2. Apply mapping changes')).toBeGreaterThan(buttons.indexOf('1. Preview sync'))
        expect(buttons.indexOf('3. Save harness')).toBeGreaterThan(buttons.indexOf('2. Apply mapping changes'))
        expect(container.querySelector('[data-testid="ql-save-state-chip"]').textContent).not.toBe('Draft saved')
        expect(container.querySelector('[data-testid="ql-publish-hint"]').textContent).toMatch(
            /Publish from the header so Live uses the saved tables/
        )
        expect(container.querySelector('[data-testid="ql-publish-hint"]').textContent).toMatch(
            /eligible PostgreSQL source after team-dataset approval/
        )
        expect(container.textContent).not.toContain('Dashflow sources')
    })

    test('says Save updates Live when Publish instantly is on', async () => {
        const { nodes, edges } = makeNodesAndEdges()
        const onApplyGraphUpdate = jest.fn()
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-1', name: 'ZZ-TEST-harness', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: { version: 1, enabled: true, revision: 1, catalogOnly: true },
                        draftStatus: {
                            enabled: true,
                            mode: 'live',
                            reason: 'publish-instantly',
                            publishInstantly: true
                        },
                        nodes,
                        edges,
                        onApplyGraphUpdate
                    })
                )
            )
        })
        await flush()
        expect(container.querySelector('[data-testid="ql-ordered-path"]').textContent).toBe(
            'Choose a specialist, pick the tables it may read, preview, apply, then save. Save updates Live.'
        )
        act(() => {
            byTestId(container, 'ql-relation-checkbox-"analytics"."fact_orders"').querySelector('input').click()
        })
        act(() => {
            byTestId(container, 'ql-preview-sync').click()
        })
        await flush()
        await flush()
        act(() => {
            byTestId(container, 'ql-apply-mapping-changes').click()
        })
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
        expect(byTestId(container, 'ql-workbench-status').textContent).toBe(
            'Save the harness. Save updates Live. Dashflows can use those published tables only for an eligible PostgreSQL source after team-dataset approval.'
        )
        expect(byTestId(container, 'ql-workbench-status').textContent).not.toMatch(/publish from the header/)
        expect(container.querySelector('[data-testid="ql-publish-hint"]')).toBeNull()
    })

    test('keeps save-then-publish wording when Publish instantly is off', async () => {
        const { nodes, edges } = makeNodesAndEdges()
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-1', name: 'ZZ-TEST-harness', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: { version: 1, enabled: true, revision: 1, catalogOnly: true },
                        draftStatus: { enabled: true, mode: 'draft' },
                        nodes,
                        edges
                    })
                )
            )
        })
        await flush()
        expect(container.querySelector('[data-testid="ql-ordered-path"]').textContent).toBe(
            'Choose a specialist, pick the tables it may read, preview, apply, save, then publish.'
        )
        act(() => {
            byTestId(container, 'ql-relation-checkbox-"analytics"."fact_orders"').querySelector('input').click()
        })
        act(() => {
            byTestId(container, 'ql-preview-sync').click()
        })
        await flush()
        await flush()
        act(() => {
            byTestId(container, 'ql-apply-mapping-changes').click()
        })
        expect(byTestId(container, 'ql-workbench-status').textContent).toMatch(
            /Save the harness. Then publish from the header so Live uses the saved tables./
        )
        expect(byTestId(container, 'ql-workbench-status').textContent).not.toMatch(/Save updates Live/)
    })
})
