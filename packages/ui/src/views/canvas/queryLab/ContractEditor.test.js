/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
jest.mock('@/api/queryLab', () => ({
    __esModule: true,
    default: {
        evaluate: jest.fn(),
        getFeatures: jest.fn(),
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
        message: e?.response?.data?.message || e?.message || 'Request failed'
    })
}))

import { createElement, createRef } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import queryLabApi from '@/api/queryLab'
import ContractEditor from './ContractEditor'

const theme = createTheme()
const flush = () =>
    act(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
    })

const byTestId = (rootEl, id) =>
    Array.from(rootEl.querySelectorAll('[data-testid]')).find((el) => el.getAttribute('data-testid') === id) || null

describe('Contract editor lifecycle', () => {
    let container
    let root

    beforeEach(() => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        jest.clearAllMocks()
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
    })

    const render = async (visible = true, props = {}) => {
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(ContractEditor, {
                        chatflowId: 'flow-1',
                        chatflowUpdatedDate: '2026-12-23T00:00:00.000Z',
                        activeSpecialistId: 'sp_1',
                        activeConnectionId: 'pg_1',
                        currentUserId: 'owner-1',
                        visible,
                        ...props
                    })
                )
            )
        })
        await flush()
    }

    it('checks only approved pins on request and hides comparisons on stale approvals', async () => {
        const settings = { revision: 4, contractEnabled: true, contractsEffective: true, lineageEnabled: true }
        const draft = { schemaVersion: 1, ownerId: 'person', terms: [], metrics: [], joins: [] }
        const data = {
            draft,
            approved: draft,
            activeRevision: 3,
            approval: { stale: false },
            advisory: {
                findings: [
                    { pin: 'pq_orders', connection: 'db', specialist: 'seller', metric: 'Revenue' },
                    { pin: 'pq_unknown', connection: 'db', specialist: 'seller', reason: 'Check join keys.' }
                ],
                limited: true
            }
        }
        queryLabApi.getFeatures.mockResolvedValue({ data: settings })
        queryLabApi.getContract.mockResolvedValue({ data })
        await render()
        expect(byTestId(container, 'ql-advisory-report')).toBeFalsy()
        queryLabApi.getFeatures.mockResolvedValue({ data: { ...settings, advisoryChecksEnabled: true } })
        await act(async () => byTestId(container, 'ql-advisory-enable').click())
        expect(queryLabApi.saveFeatures).toHaveBeenCalledWith('flow-1', {
            expectedStateRevision: 4,
            contractEnabled: true,
            advisoryChecksEnabled: true,
            expectedResultsEnabled: false,
            lineageEnabled: true
        })
        const report = byTestId(container, 'ql-advisory-report')
        expect(report.textContent).toContain('1 needs review')
        expect(report.textContent).toContain('Review incomplete')
        expect(report.textContent).toContain('pq_unknown')
        expect(report.textContent).toContain('Revenue')
        await render(false)
        queryLabApi.getContract.mockResolvedValue({ data: { ...data, approval: { stale: true } } })
        await render(true)
        expect(byTestId(container, 'ql-advisory-report').textContent).toContain('Refresh the catalog')
        expect(container.textContent).not.toContain('pq_orders')
    })

    it('runs by approved case ID only and shows an evidence summary', async () => {
        queryLabApi.getFeatures.mockResolvedValue({
            data: { revision: 2, contractEnabled: true, contractsEffective: true, expectedResultsEnabled: true, lineageEnabled: true }
        })
        const draft = { schemaVersion: 1, ownerId: 'owner', terms: [], metrics: [], joins: [] }
        queryLabApi.getContract.mockResolvedValue({
            data: {
                draft,
                approved: { ...draft, expectations: [{ id: 'net' }] },
                approval: { stale: false },
                activeRevision: 3,
                lineage: [{ id: 'net', label: 'Net sales', sources: ['demo.orders'] }]
            }
        })
        queryLabApi.evaluate.mockResolvedValue({ data: { revision: 3, outcome: 'different', extra: 1, missing: 2 } })
        await render()
        expect(container.textContent).toContain('demo.orders')
        await act(async () =>
            Array.from(container.querySelectorAll('button'))
                .find((el) => el.textContent.includes('Run net'))
                .click()
        )
        expect(queryLabApi.evaluate).toHaveBeenCalledWith('flow-1', 'net', 3)
        expect(container.textContent).toContain('2 missing and 1 extra')
    })

    it('keeps contracts off until enabled and preserves draft lifecycle actions', async () => {
        queryLabApi.getFeatures.mockResolvedValue({ data: { revision: 0, contractEnabled: false, contractsEffective: false } })
        await render()
        expect(container.textContent).toMatch(/Contracts stay off/)
        expect(queryLabApi.getContract).not.toHaveBeenCalled()

        queryLabApi.getFeatures.mockResolvedValue({ data: { revision: 1, contractEnabled: true, contractsEffective: true } })
        queryLabApi.saveFeatures.mockResolvedValue({ data: { revision: 1, contractEnabled: true, contractsEffective: true } })
        queryLabApi.getContract.mockResolvedValue({
            data: {
                draftRevision: 0,
                draft: { schemaVersion: 1, ownerId: 'owner-1', terms: [], metrics: [], joins: [] },
                draftContentIdentity: null,
                draftProposed: false,
                diff: [],
                graphRevision: 'g1'
            }
        })
        await act(async () => {
            byTestId(container, 'ql-contract-enable').click()
        })
        await flush()
        expect(queryLabApi.saveFeatures).toHaveBeenCalled()

        queryLabApi.validateContract.mockResolvedValue({ data: { ok: true, unresolved: [] } })
        await act(async () => {
            byTestId(container, 'ql-contract-validate').click()
        })
        await flush()
        expect(queryLabApi.validateContract).toHaveBeenCalled()

        const addTerm = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add term')
        await act(async () => {
            addTerm.click()
        })
        const addMetric = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add metric')
        await act(async () => {
            addMetric.click()
        })
        const addJoin = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add join')
        await act(async () => {
            addJoin.click()
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0')).toBeTruthy()
        expect(container.textContent).toMatch(/Term label/)
        expect(container.textContent).toMatch(/Metric label/)
        expect(container.textContent).toMatch(/Null policy/)
        expect(container.textContent).toMatch(/Join keys/)
        expect(container.textContent).toMatch(/Refresh the Query Lab catalog before approval/)

        const loadsBeforeHide = queryLabApi.getContract.mock.calls.length
        await render(false)
        expect(byTestId(container, 'ql-contract-editor')).toBeFalsy()
        await render(true)
        expect(queryLabApi.getContract.mock.calls.length).toBe(loadsBeforeHide)
        expect(byTestId(container, 'ql-contract-metric-expression-0')).toBeTruthy()
        expect(container.textContent).toMatch(/Join keys/)

        await act(async () => {
            byTestId(container, 'ql-contract-cancel').click()
        })
        await flush()
        expect(document.body.textContent).toMatch(/Save the draft, discard the edits, or keep editing/)
        await act(async () => {
            byTestId(document.body, 'ql-contract-discard').click()
        })
        expect(queryLabApi.saveContractDraft).not.toHaveBeenCalled()
    })

    const enableEditor = async (diff = []) => {
        queryLabApi.getFeatures.mockResolvedValue({ data: { revision: 1, contractEnabled: true, contractsEffective: true } })
        queryLabApi.getContract.mockResolvedValue({
            data: {
                draftRevision: 1,
                draft: {
                    schemaVersion: 1,
                    ownerId: 'owner-1',
                    terms: [{ id: 'term-1', label: 'Term', definition: 'Def', specialistIds: ['sp_1'], metricIds: [] }],
                    metrics: [
                        {
                            id: 'metric-1',
                            label: 'Metric',
                            definition: 'Def',
                            specialistIds: ['sp_1'],
                            dialect: 'postgres',
                            connectionAlias: 'pg_1',
                            relations: [{ catalog: null, schema: 'zz_test', name: 'orders' }],
                            expression: 'SUM(orders.amount)',
                            filters: [],
                            grain: { entityKeys: ['orders.id'], dimensions: [], timeZone: 'UTC' },
                            unit: 'USD',
                            nullPolicy: 'n/a',
                            allowedJoinIds: ['join-1']
                        }
                    ],
                    joins: [
                        {
                            id: 'join-1',
                            connectionAlias: 'pg_1',
                            left: { catalog: null, schema: 'zz_test', name: 'orders' },
                            right: { catalog: null, schema: 'zz_test', name: 'customers' },
                            keys: [{ left: 'customer_id', right: 'id' }],
                            joinTypes: ['inner'],
                            cardinality: 'many-to-one',
                            specialistIds: ['sp_1']
                        }
                    ]
                },
                draftContentIdentity: 'a'.repeat(64),
                draftProposed: false,
                diff,
                graphRevision: 'g1',
                stateRevision: 1,
                sourceIdentity: 'c'.repeat(64),
                activeRevision: 1
            }
        })
        await render()
    }

    const setInput = async (input, value) => {
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
            const areaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
            if (input.tagName === 'TEXTAREA') areaSetter.call(input, value)
            else setter.call(input, value)
            input.dispatchEvent(new Event('input', { bubbles: true }))
            input.dispatchEvent(new Event('change', { bubbles: true }))
        })
    }

    const withExpectedResults = async () => {
        await enableEditor()
        const { data } = await queryLabApi.getContract()
        const expectations = [
            { id: 'net', metricId: 'metric-1', pinId: 'pin-1', specialistId: 'sp_1', sampleValues: {}, rows: [{ net: '10' }] }
        ]
        const approved = { ...data.draft, expectations }
        queryLabApi.getFeatures.mockResolvedValue({
            data: { revision: 1, contractEnabled: true, contractsEffective: true, expectedResultsEnabled: true }
        })
        queryLabApi.getContract.mockResolvedValue({ data: { ...data, approved, approval: { stale: false } } })
        await render(false)
        return { data, expectations }
    }

    const clickButton = async (label) =>
        act(async () =>
            Array.from(document.body.querySelectorAll('button'))
                .find((button) => button.textContent.startsWith(label))
                .click()
        )

    it('blocks edits during a refresh and ignores late contract reads after reopening', async () => {
        await enableEditor()
        const current = await queryLabApi.getContract()
        let finish
        queryLabApi.getContract.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve
                })
        )
        await render(false)
        await render(true)
        expect(byTestId(container, 'ql-contract-metric-expression-0')).toBeNull()
        expect(byTestId(container, 'ql-contract-enable').disabled).toBe(true)
        await render(false)
        queryLabApi.getContract.mockResolvedValue({ data: { ...current.data, draftRevision: 2 } })
        await render(true)
        const input = byTestId(container, 'ql-contract-metric-expression-0')
        await setInput(input, 'SUM(orders.total)')
        await act(async () => finish(current))
        expect(byTestId(container, 'ql-contract-metric-expression-0').value).toBe('SUM(orders.total)')
        queryLabApi.saveContractDraft.mockResolvedValue({ data: { draftRevision: 3 } })
        await act(async () => byTestId(container, 'ql-contract-save').click())
        expect(queryLabApi.saveContractDraft).toHaveBeenCalledWith('flow-1', expect.objectContaining({ expectedContractRevision: 2 }))
    })

    it('does not mix settings and approval from different state revisions', async () => {
        await withExpectedResults()
        queryLabApi.getFeatures.mockResolvedValue({
            data: { revision: 2, contractEnabled: true, contractsEffective: true, expectedResultsEnabled: true }
        })
        await render()
        expect(container.textContent).toContain('settings changed')
        expect(container.textContent).not.toContain('Run net')
    })

    it('protects raw fixture edits on exit and includes valid cases in the saved draft', async () => {
        const { data, expectations } = await withExpectedResults()
        const ref = createRef()
        const onDirtyChange = jest.fn()
        await render(true, { ref, onDirtyChange })
        await clickButton('Edit expected results')
        const input = document.querySelector('[role="dialog"] textarea')
        await setInput(input, '[')
        expect(onDirtyChange).toHaveBeenLastCalledWith(true)
        expect(ref.current.isDirty()).toBe(true)
        await expect(ref.current.saveDraft()).rejects.toThrow('Use an array')
        expect(queryLabApi.saveContractDraft).not.toHaveBeenCalled()
        await setInput(input, JSON.stringify(expectations))
        queryLabApi.saveContractDraft.mockResolvedValue({ data: { draftRevision: 2 } })
        queryLabApi.getContract.mockResolvedValue({ data: { ...data, draftRevision: 2, draft: { ...data.draft, expectations } } })
        await act(async () => {
            await ref.current.saveDraft()
        })
        expect(queryLabApi.saveContractDraft).toHaveBeenCalledWith(
            'flow-1',
            expect.objectContaining({
                expectedContractRevision: 1,
                content: { ...data.draft, expectations }
            })
        )
        expect(onDirtyChange).toHaveBeenLastCalledWith(false)
        expect(ref.current.isDirty()).toBe(false)
    })

    it('keeps edited expectations separate from approved checks and clears pending JSON on discard', async () => {
        const { expectations } = await withExpectedResults()
        const ref = createRef()
        await render(true, { ref })
        await clickButton('Edit expected results')
        await setInput(document.querySelector('[role="dialog"] textarea'), JSON.stringify(expectations))
        await clickButton('Apply to draft')
        expect(container.textContent).toContain('Edit expected results (1)')
        const runButton = Array.from(container.querySelectorAll('button')).find((el) => el.textContent.includes('Run net'))
        expect(runButton.disabled).toBe(true)
        await clickButton('Edit expected results')
        await setInput(document.querySelector('[role="dialog"] textarea'), '[')
        await act(async () => ref.current.discardDraft())
        expect(ref.current.isDirty()).toBe(false)
        expect(container.textContent).toContain('Edit expected results (0)')
        expect(runButton.disabled).toBe(false)
        expect(queryLabApi.saveContractDraft).not.toHaveBeenCalled()
    })

    it.each(['success', 'error'])('ignores a late comparison %s after a newer run', async (outcome) => {
        await withExpectedResults()
        await render()
        let finish
        queryLabApi.evaluate.mockImplementationOnce(
            () =>
                new Promise((resolve, reject) => {
                    finish = () =>
                        outcome === 'error'
                            ? reject(new Error('old error'))
                            : resolve({ data: { revision: 1, outcome: 'match', metricReviewed: true, actualCount: 7 } })
                })
        )
        await clickButton('Run net')
        await render(false)
        await render(true)
        queryLabApi.evaluate.mockResolvedValue({ data: { revision: 1, outcome: 'inconclusive', reason: 'Incomplete rows' } })
        await clickButton('Run net')
        await act(async () => finish())
        expect(container.textContent).toContain('Incomplete rows')
        expect(container.textContent).not.toContain('old error')
        expect(container.textContent).not.toContain('All 7 rows match')
    })

    it('preserves unsaved definitions across harness draft saves and uses local dialects for new aliases', async () => {
        await enableEditor()
        await dirtyExpression()
        await render(true, { draftHash: 'after-mapping', connectionDialects: { sf_2: 'soql' } })
        expect(queryLabApi.getContract).toHaveBeenCalledTimes(1)
        expect(byTestId(container, 'ql-contract-metric-expression-0').value).toBe('SUM(orders.amount) + 1')
        await clickButton('Add metric')
        await setInput(byTestId(container, 'ql-contract-metric-connection-1'), 'sf_2')
        queryLabApi.validateContract.mockResolvedValue({ data: {} })
        await act(async () => byTestId(container, 'ql-contract-validate').click())
        expect(queryLabApi.validateContract.mock.calls[0][1].content.metrics[1]).toMatchObject({
            connectionAlias: 'sf_2',
            dialect: 'soql',
            relations: [{ schema: 'sfdc', name: '' }]
        })
    })

    it('reloads the matching draft contents and revision when toggling advisory checks after a concurrent save', async () => {
        await enableEditor()
        const settings = {
            revision: 1,
            queryLabEnabled: true,
            contractEnabled: true,
            contractsEffective: true,
            expectedResultsEnabled: true,
            lineageEnabled: true
        }
        queryLabApi.getFeatures.mockResolvedValue({ data: settings })
        await render(false)
        await render(true)
        const newer = { schemaVersion: 1, ownerId: 'owner-2', terms: [], metrics: [], joins: [] }
        queryLabApi.getFeatures.mockResolvedValue({ data: { ...settings, revision: 2, advisoryChecksEnabled: true } })
        queryLabApi.getContract.mockResolvedValue({ data: { draftRevision: 2, draft: newer } })
        await act(async () => byTestId(container, 'ql-advisory-enable').click())
        expect(queryLabApi.saveFeatures).toHaveBeenCalledWith('flow-1', {
            expectedStateRevision: 1,
            contractEnabled: true,
            advisoryChecksEnabled: true,
            expectedResultsEnabled: true,
            lineageEnabled: true
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0')).toBeFalsy()
        const addTerm = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add term')
        await act(async () => addTerm.click())
        expect(byTestId(container, 'ql-advisory-enable').disabled).toBe(true)
        queryLabApi.saveContractDraft.mockResolvedValue({ data: { draftRevision: 3 } })
        await act(async () => byTestId(container, 'ql-contract-save').click())
        expect(queryLabApi.saveContractDraft).toHaveBeenCalledWith(
            'flow-1',
            expect.objectContaining({
                expectedContractRevision: 2,
                expectedStateRevision: 2,
                content: expect.objectContaining({ ownerId: 'owner-2', metrics: [], joins: [] })
            })
        )
    })

    it('keeps list punctuation while typing and parses on blur', async () => {
        await enableEditor()
        const specialists = byTestId(container, 'ql-contract-term-specialists-0')
        expect(specialists).toBeTruthy()
        await setInput(specialists, 'sp_1, ')
        expect(specialists.value).toBe('sp_1, ')
        const keys = byTestId(container, 'ql-contract-join-keys-0')
        await setInput(keys, 'customer_id:id, ')
        expect(keys.value).toBe('customer_id:id, ')
        const types = byTestId(container, 'ql-contract-join-types-0')
        await setInput(types, 'inner, left')
        expect(types.value).toBe('inner, left')
        const filters = byTestId(container, 'ql-contract-metric-filters-0')
        await setInput(filters, "orders.status = 'completed'\n")
        expect(filters.value).toBe("orders.status = 'completed'\n")
        await act(async () => {
            specialists.focus()
            specialists.blur()
        })
        expect(specialists.value).toBe('sp_1')
    })

    it('scrolls the editor and keeps action buttons reachable', async () => {
        await enableEditor()
        const editor = byTestId(container, 'ql-contract-editor')
        const scroll = byTestId(container, 'ql-contract-scroll')
        const actions = byTestId(container, 'ql-contract-actions')
        expect(editor).toBeTruthy()
        expect(scroll).toBeTruthy()
        expect(actions).toBeTruthy()
        expect(actions.contains(byTestId(container, 'ql-contract-save'))).toBe(true)
        expect(scroll.contains(byTestId(container, 'ql-contract-save'))).toBe(false)
    })

    it('removes terms, metrics, joins and relations from the draft only', async () => {
        await enableEditor()
        await act(async () => {
            byTestId(container, 'ql-contract-remove-relation-0-0').click()
        })
        expect(container.textContent).not.toMatch(/Relation name/)
        await act(async () => {
            byTestId(container, 'ql-contract-remove-term-0').click()
        })
        expect(byTestId(container, 'ql-contract-term-specialists-0')).toBeFalsy()
        await act(async () => {
            byTestId(container, 'ql-contract-remove-metric-0').click()
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0')).toBeFalsy()
        await act(async () => {
            byTestId(container, 'ql-contract-remove-join-0').click()
        })
        expect(byTestId(container, 'ql-contract-join-keys-0')).toBeFalsy()
        expect(queryLabApi.saveContractDraft).not.toHaveBeenCalled()
    })

    it('shows before and after values and distinguishes additions from removals', async () => {
        await enableEditor([
            { kind: 'metrics', id: 'metric-1', field: 'unit', before: 'USD', after: 'EUR' },
            { kind: 'terms', id: 'term-2', field: '*', before: null, after: { id: 'term-2' } },
            { kind: 'joins', id: 'join-old', field: '*', before: { id: 'join-old' }, after: null }
        ])
        expect(container.textContent).toMatch(/Changed metrics metric-1 · unit: USD → EUR/)
        expect(container.textContent).toMatch(/Added terms term-2/)
        expect(container.textContent).toMatch(/Removed joins join-old/)
        await act(async () => {
            byTestId(container, 'ql-contract-approve').click()
        })
        expect(document.body.textContent).toMatch(/Before: USD/)
        expect(document.body.textContent).toMatch(/After: EUR/)
        expect(document.body.textContent).toMatch(/Added terms term-2/)
        expect(document.body.textContent).toMatch(/Removed joins join-old/)
    })

    it('keeps the draft visible and asks for a catalog refresh when evidence has expired', async () => {
        await enableEditor()
        const current = await queryLabApi.getContract()
        queryLabApi.getContract.mockResolvedValue({
            data: { ...current.data, reviewedSources: [{ alias: 'pg_1', catalogFingerprint: null }] }
        })
        await act(async () => {
            byTestId(container, 'ql-contract-approve').click()
        })
        expect(byTestId(container, 'ql-contract-error').textContent).toContain('Refresh the Query Lab catalog')
        expect(byTestId(document.body, 'ql-contract-approve-confirm')).toBeNull()
        expect(queryLabApi.approveContract).not.toHaveBeenCalled()
    })

    it('binds approval to the source identity read when opening review', async () => {
        await enableEditor()
        const current = await queryLabApi.getContract()
        queryLabApi.getContract.mockResolvedValue({ data: { ...current.data, sourceIdentity: 'd'.repeat(64) } })
        queryLabApi.approveContract.mockResolvedValue({ data: { revision: 2 } })
        await act(async () => {
            byTestId(container, 'ql-contract-approve').click()
        })
        await act(async () => {
            byTestId(document.body, 'ql-contract-approve-confirm').click()
        })
        expect(queryLabApi.approveContract).toHaveBeenCalledWith(
            'flow-1',
            expect.objectContaining({ expectedSourceIdentity: 'd'.repeat(64) })
        )
    })

    it('asks before deactivate discards unsaved contract edits', async () => {
        await enableEditor()
        const expression = byTestId(container, 'ql-contract-metric-expression-0')
        await setInput(expression, 'SUM(orders.amount) + 1')
        expect(byTestId(container, 'ql-contract-deactivate').disabled).toBe(false)
        await act(async () => {
            byTestId(container, 'ql-contract-deactivate').click()
        })
        expect(document.body.textContent).toMatch(/Save the draft, discard the edits, or keep editing before deactivating/)
        expect(queryLabApi.deactivateContract).not.toHaveBeenCalled()
        await act(async () => {
            byTestId(document.body, 'ql-contract-deactivate-cancel').click()
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0').value).toBe('SUM(orders.amount) + 1')
        queryLabApi.deactivateContract.mockResolvedValue({ data: { ok: true } })
        await act(async () => {
            byTestId(container, 'ql-contract-deactivate').click()
        })
        await act(async () => {
            byTestId(document.body, 'ql-contract-deactivate-discard').click()
        })
        await flush()
        expect(queryLabApi.deactivateContract).toHaveBeenCalled()
    })

    const dirtyExpression = async () => {
        const expression = byTestId(container, 'ql-contract-metric-expression-0')
        await setInput(expression, 'SUM(orders.amount) + 1')
        return expression
    }

    it('uses the revision returned by saving before proposing', async () => {
        await enableEditor()
        await dirtyExpression()
        await setInput(byTestId(container, 'ql-contract-prompt'), 'tighten the metric')
        queryLabApi.saveContractDraft.mockResolvedValue({ data: { draftRevision: 42 } })
        queryLabApi.proposeContract.mockResolvedValue({ data: { ok: true } })
        await act(async () => {
            byTestId(container, 'ql-contract-propose').click()
        })
        await act(async () => {
            byTestId(document.body, 'ql-contract-replace-save').click()
        })
        expect(queryLabApi.proposeContract).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ expectedContractRevision: 42 })
        )
    })

    it('asks before propose replaces unsaved contract edits', async () => {
        await enableEditor()
        await dirtyExpression()
        await setInput(byTestId(container, 'ql-contract-prompt'), 'tighten the metric')
        await act(async () => {
            byTestId(container, 'ql-contract-propose').click()
        })
        expect(document.body.textContent).toMatch(/Save the draft, discard the edits, or keep editing before proposing a replacement/)
        expect(queryLabApi.proposeContract).not.toHaveBeenCalled()
        await act(async () => {
            byTestId(document.body, 'ql-contract-replace-cancel').click()
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0').value).toBe('SUM(orders.amount) + 1')
        queryLabApi.proposeContract.mockResolvedValue({ data: { ok: true } })
        await act(async () => {
            byTestId(container, 'ql-contract-propose').click()
        })
        await act(async () => {
            byTestId(document.body, 'ql-contract-replace-discard').click()
        })
        await flush()
        expect(queryLabApi.proposeContract).toHaveBeenCalled()
    })

    it('asks before switching contracts off or on replaces unsaved contract edits', async () => {
        await enableEditor()
        await dirtyExpression()
        await act(async () => {
            byTestId(container, 'ql-contract-enable').click()
        })
        expect(document.body.textContent).toMatch(/Save the draft, discard the edits, or keep editing before changing semantic contracts/)
        expect(queryLabApi.saveFeatures).not.toHaveBeenCalled()
        await act(async () => {
            byTestId(document.body, 'ql-contract-replace-cancel').click()
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0').value).toBe('SUM(orders.amount) + 1')
        queryLabApi.saveFeatures.mockResolvedValue({ data: { revision: 2, contractEnabled: false, contractsEffective: false } })
        queryLabApi.getFeatures.mockResolvedValue({ data: { revision: 2, contractEnabled: false, contractsEffective: false } })
        await act(async () => {
            byTestId(container, 'ql-contract-enable').click()
        })
        await act(async () => {
            byTestId(document.body, 'ql-contract-replace-discard').click()
        })
        await flush()
        expect(queryLabApi.saveFeatures).toHaveBeenCalled()
        queryLabApi.saveFeatures.mockResolvedValue({ data: { revision: 3, contractEnabled: true, contractsEffective: true } })
        const current = await queryLabApi.getContract()
        queryLabApi.getContract.mockResolvedValue({ data: { ...current.data, stateRevision: 3 } })
        queryLabApi.getFeatures.mockResolvedValue({ data: { revision: 3, contractEnabled: true, contractsEffective: true } })
        await act(async () => {
            byTestId(container, 'ql-contract-enable').click()
        })
        await flush()
        expect(byTestId(container, 'ql-contract-metric-expression-0')).toBeTruthy()
    })

    it('keeps unsaved contract edits across draft and approved mode switches', async () => {
        await enableEditor()
        await dirtyExpression()
        const approved = Array.from(container.querySelectorAll('[role="tab"]')).find((tab) => tab.textContent === 'Approved revision')
        const draftTab = Array.from(container.querySelectorAll('[role="tab"]')).find((tab) => tab.textContent === 'Draft')
        expect(approved).toBeTruthy()
        await act(async () => {
            approved.click()
        })
        await act(async () => {
            draftTab.click()
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0').value).toBe('SUM(orders.amount) + 1')
    })

    it('asks before cancel discards unsaved contract edits', async () => {
        await enableEditor()
        await dirtyExpression()
        await act(async () => {
            byTestId(container, 'ql-contract-cancel').click()
        })
        expect(document.body.textContent).toMatch(/Save the draft, discard the edits, or keep editing/)
        await act(async () => {
            Array.from(document.body.querySelectorAll('button'))
                .find((button) => button.textContent === 'Cancel' && button.closest('[role="dialog"]'))
                .click()
        })
        expect(byTestId(container, 'ql-contract-metric-expression-0').value).toBe('SUM(orders.amount) + 1')
    })
})
