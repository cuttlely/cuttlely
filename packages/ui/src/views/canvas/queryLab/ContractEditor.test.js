/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
jest.mock('@/api/queryLab', () => ({
    __esModule: true,
    default: {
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

import { createElement } from 'react'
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

    const render = async (visible = true) => {
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(ContractEditor, {
                        chatflowId: 'flow-1',
                        chatflowUpdatedDate: '2026-12-23T00:00:00.000Z',
                        specialists: [{ id: 'sp_1' }],
                        connections: ['pg_1'],
                        currentUserId: 'owner-1',
                        visible
                    })
                )
            )
        })
        await flush()
    }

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
})
