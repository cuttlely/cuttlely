/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import fs from 'fs'
import path from 'path'
import { deserialize, serialize } from 'v8'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import marketplacesApi from '@/api/marketplaces'
import credentialsApi from '@/api/credentials'
import nodesApi from '@/api/nodes'
import Marketplace from './index'
import MarketplaceCanvas from './MarketplaceCanvas'
import MarketplaceCanvasV2 from '../agentflowsv2/MarketplaceCanvas'
import { enqueueSnackbar } from '@/store/actions'

import { cardsAfterPreviewKey, templatePreviewProps, templateAddress, findTemplate, loadTemplate } from './templatePreview'

let mockPermissions
const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: (select) => select({ customization: { isDarkMode: false } })
}))
jest.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({ hasPermission: (keys) => keys.split(',').some((key) => mockPermissions.includes(key)), hasDisplay: () => true })
}))
jest.mock('@/api/marketplaces', () => ({
    __esModule: true,
    default: {
        getAllTemplatesFromMarketplaces: jest.fn(),
        getAllCustomTemplates: jest.fn()
    }
}))
jest.mock('@/api/credentials', () => ({ __esModule: true, default: { getAllCredentials: jest.fn() } }))
jest.mock('@/api/nodes', () => ({
    __esModule: true,
    default: { getAllNodes: jest.fn(), getNodePackIndex: jest.fn(), getNodesByCategory: jest.fn() }
}))
jest.mock('@/store/constant', () => ({ baseURL: '', AGENTFLOW_ICONS: [], cardGridColumns: 'repeat(2, 1fr)', gridSpacing: 2 }))
jest.mock('@/utils/useNotifier', () => () => {})
jest.mock('@/hooks/useConfirm', () => ({ __esModule: true, default: () => ({ confirm: jest.fn() }) }))
jest.mock('@/store/context/ErrorContext', () => ({ useError: () => ({ error: null, setError: jest.fn(), handleError: jest.fn() }) }))
jest.mock('@/ui-component/flow/WhichFlow', () => () => null)
jest.mock('@/views/tools/ToolDialog', () => () => null)
jest.mock('@/ui-component/dialog/ConfirmDialog', () => () => null)
jest.mock('@/ui-component/dialog/ShareWithWorkspaceDialog', () => () => null)
jest.mock('@/ui-component/table/MarketplaceTable', () => ({ MarketplaceTable: () => null }))
jest.mock('@/ui-component/cards/MainCard', () => {
    const PropTypes = require('prop-types')
    const Card = ({ children }) => <main>{children}</main>
    Card.propTypes = { children: PropTypes.node }
    return Card
})
jest.mock('@/ui-component/cards/ItemCard', () => {
    const PropTypes = require('prop-types')
    const Card = ({ data, onClick }) => <button onClick={onClick}>{data.templateName || data.name}</button>
    Card.propTypes = { data: PropTypes.object, onClick: PropTypes.func }
    return Card
})
jest.mock('@/layout/MainLayout/ViewHeader', () => {
    const PropTypes = require('prop-types')
    const Header = ({ filters, children }) => (
        <header>
            {filters}
            {children}
        </header>
    )
    Header.propTypes = { filters: PropTypes.node, children: PropTypes.node }
    return Header
})
jest.mock('@/hooks/useCanvasLook', () => ({ __esModule: true, default: () => ['classic', jest.fn()] }))
jest.mock('./MarketplaceCanvasNode', () => () => null)
jest.mock('../canvas/StickyNote', () => () => null)
jest.mock('../canvas/NodeSidePanel', () => () => null)
jest.mock('../agentflowsv2/AgentFlowNode', () => () => null)
jest.mock('../agentflowsv2/AgentFlowEdge', () => () => null)
jest.mock('../agentflowsv2/IterationNode', () => () => null)
jest.mock('../agentflowsv2/StickyNote', () => () => null)
jest.mock('../agentflowsv2/EditNodeDialog', () => () => null)
jest.mock('@/store/context/ReactFlowContext', () => ({ flowContext: require('react').createContext({ setReactFlowInstance: () => {} }) }))
jest.mock('reactflow', () => {
    const React = require('react')
    const PropTypes = require('prop-types')
    const Flow = ({ nodes, children }) => (
        <div data-testid='preview-cards'>
            {(nodes || []).map((node) => (
                <span key={node.id}>{node.id}</span>
            ))}
            {children}
        </div>
    )
    Flow.propTypes = { nodes: PropTypes.array, children: PropTypes.node }
    const Wrapper = ({ children }) => <>{children}</>
    Wrapper.propTypes = { children: PropTypes.node }
    return {
        __esModule: true,
        default: Flow,
        Controls: Wrapper,
        ReactFlowProvider: Wrapper,
        Background: () => null,
        useNodesState: (initial) => [...React.useState(initial), () => {}],
        useEdgesState: (initial) => [...React.useState(initial), () => {}]
    }
})

function Destination() {
    const location = useLocation()
    return <output data-testid='destination'>{JSON.stringify({ path: location.pathname, flow: location.state?.templateFlowData })}</output>
}

function showPreview(initialEntries, initialIndex) {
    return render(
        <MemoryRouter initialEntries={initialEntries} initialIndex={initialIndex}>
            <Routes>
                <Route path='/marketplace/:id' element={<MarketplaceCanvas />} />
                <Route path='/v2/marketplace/:id' element={<MarketplaceCanvasV2 />} />
                <Route path='*' element={<Destination />} />
            </Routes>
        </MemoryRouter>
    )
}

beforeEach(() => {
    jest.clearAllMocks()
    global.structuredClone = (value) => deserialize(serialize(value))
    mockPermissions = ['templates:marketplace', 'templates:custom', 'chatflows:create', 'agentflows:create']
    marketplacesApi.getAllTemplatesFromMarketplaces.mockResolvedValue({ data: [] })
    marketplacesApi.getAllCustomTemplates.mockResolvedValue({ data: [] })
    credentialsApi.getAllCredentials.mockResolvedValue({ data: [] })
    nodesApi.getNodesByCategory.mockResolvedValue({ data: [] })
    nodesApi.getAllNodes.mockResolvedValue({ data: [] })
    nodesApi.getNodePackIndex.mockResolvedValue({ data: { nodes: [] } })
    localStorage.clear()
})

const previewFiles = [path.join(__dirname, 'MarketplaceCanvas.jsx'), path.join(__dirname, '../agentflowsv2/MarketplaceCanvas.jsx')]

describe('template preview keyboard', () => {
    const cards = [
        { id: 'promptTemplate_0', selected: true },
        { id: 'chatOpenAI_0', selected: true }
    ]

    test('Backspace and Delete leave every card', () => {
        expect(templatePreviewProps).toEqual({ deleteKeyCode: null, elementsSelectable: false })
        expect(cardsAfterPreviewKey(cards, 'Delete')).toEqual(cards)
        expect(cardsAfterPreviewKey(cards, 'Backspace')).toEqual(cards)
        expect(cardsAfterPreviewKey(cards, 'Delete', { deleteKeyCode: ['Delete'], elementsSelectable: true })).toEqual([])
    })

    test('both template previews pass those props to the canvas', () => {
        for (const file of previewFiles) {
            const source = fs.readFileSync(file, 'utf8')
            expect(source).toContain('templatePreviewProps')
            expect(source).toContain('{...templatePreviewProps}')
        }
    })
})

describe('template links', () => {
    const shipped = { id: 'fresh', type: 'Chatflow', templateName: 'Conversation Chain', flowData: '{"nodes":[{"id":"model"}],"edges":[]}' }
    const custom = { id: 'saved', type: 'AgentflowV2', name: 'My workflow & notes', flowData: shipped.flowData }
    const api = () => ({
        getAllTemplatesFromMarketplaces: jest.fn().mockResolvedValue({ data: [shipped] }),
        getAllCustomTemplates: jest.fn().mockResolvedValue({ data: [custom] })
    })

    it('a template address carries type and name', () => {
        for (const template of [shipped, custom]) {
            const address = new URL(templateAddress(template), 'https://example.test')
            expect(address.pathname).toBe(template.type === 'AgentflowV2' ? '/v2/marketplace/saved' : '/marketplace/fresh')
            expect(address.searchParams.get('type')).toBe(template.type)
            expect(address.searchParams.get('name')).toBe(template.templateName || template.name)
        }
    })

    it('findTemplate prefers the id, then type and name', () => {
        expect(findTemplate([shipped, custom], { id: 'saved', type: shipped.type, name: shipped.templateName })).toBe(custom)
        expect(findTemplate([shipped, custom], { id: 'old', type: shipped.type, name: shipped.templateName })).toBe(shipped)
        expect(findTemplate([shipped], { type: 'Harness', name: shipped.templateName })).toBeNull()
        expect(findTemplate([shipped], {})).toBeNull()
    })

    it('loadTemplate uses router state when it has the flow', async () => {
        const calls = api()
        expect(await loadTemplate({}, shipped, calls, () => true)).toBe(shipped)
        expect(calls.getAllTemplatesFromMarketplaces).not.toHaveBeenCalled()
        expect(calls.getAllCustomTemplates).not.toHaveBeenCalled()
    })

    it('loadTemplate fetches for a direct link', async () => {
        const calls = api()
        expect(await loadTemplate({ id: 'old', type: shipped.type, name: shipped.templateName }, null, calls, () => true)).toEqual({
            ...shipped,
            name: shipped.templateName
        })
        expect(await loadTemplate({ id: 'saved' }, null, calls, () => true)).toEqual(custom)
        expect(calls.getAllTemplatesFromMarketplaces).toHaveBeenCalledTimes(2)
        expect(calls.getAllCustomTemplates).toHaveBeenCalledTimes(2)
    })

    it.each(['templates:marketplace', 'templates:custom', 'neither'])('loads only the allowed endpoints: %s', async (permission) => {
        const calls = api()
        await loadTemplate({ id: 'saved' }, {}, calls, (key) => key === permission)
        expect(calls.getAllTemplatesFromMarketplaces).toHaveBeenCalledTimes(permission === 'templates:marketplace' ? 1 : 0)
        expect(calls.getAllCustomTemplates).toHaveBeenCalledTimes(permission === 'templates:custom' ? 1 : 0)
    })

    it('a rejected request does not throw and nothing found returns null', async () => {
        const calls = api()
        calls.getAllTemplatesFromMarketplaces.mockRejectedValue(new Error('offline'))
        expect(await loadTemplate({ id: 'saved' }, null, calls, () => true)).toEqual(custom)
        calls.getAllCustomTemplates.mockRejectedValue(new Error('offline'))
        expect(await loadTemplate({ id: 'missing' }, null, calls, () => true)).toBeNull()
    })

    it('both preview pages load by address and adapt the copy', () => {
        for (const file of previewFiles) {
            const source = fs.readFileSync(file, 'utf8')
            expect(source).toContain('loadTemplate(')
            expect(source).toContain('useSearchParams')
            expect(source).toContain('templateForUse(')
            expect(source).not.toMatch(/= state\b(?!\?)/)
            expect(source).toContain("data-testid='template-missing'")
            expect(source).toContain('Loading template…')
        }
        expect(fs.readFileSync(path.join(__dirname, 'index.jsx'), 'utf8')).toContain('templateAddress(')
        expect(fs.readFileSync(path.join(__dirname, 'MarketplaceCanvasHeader.jsx'), 'utf8')).toContain("navigate('/marketplaces')")
    })
})

describe.each(['Chatflow', 'Harness', 'ETL', 'AgentflowV2'])('%s direct template preview', (type) => {
    const flow = { nodes: [{ id: 'example_0', data: { name: 'example', inputs: {} } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }
    const shipped = { id: 'fresh-id', type, templateName: 'Working example', flowData: JSON.stringify(flow) }
    const address = templateAddress({ ...shipped, id: 'previous-id' })
    const destination = { Chatflow: '/canvas', Harness: '/harnesscanvas', ETL: '/etlcanvas', AgentflowV2: '/v2/agentcanvas' }[type]

    it('loads the full flow from a fresh list and copies its nodes', async () => {
        let finish
        marketplacesApi.getAllTemplatesFromMarketplaces.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve
            })
        )
        showPreview([address])
        expect(screen.getByRole('status').textContent).toBe('Loading template…')
        expect(screen.queryByRole('button', { name: 'Use Template' })).toBeNull()
        finish({ data: [shipped] })
        expect(await screen.findByText('Working example')).toBeTruthy()
        await waitFor(() => expect(screen.getByTestId('preview-cards').textContent).toContain('example_0'))
        fireEvent.click(screen.getByRole('button', { name: 'Use Template' }))
        const copied = JSON.parse((await screen.findByTestId('destination')).textContent)
        expect(copied.path).toBe(destination)
        expect(JSON.parse(copied.flow)).toEqual(flow)
    })

    it('a missing template offers Browse templates and cannot copy an empty flow', async () => {
        showPreview([address])
        expect(await screen.findByTestId('template-missing')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Use Template' })).toBeNull()
        fireEvent.click(screen.getByRole('link', { name: 'Browse templates' }))
        expect(JSON.parse(screen.getByTestId('destination').textContent).path).toBe('/marketplaces')
    })

    it('Back from a new tab returns to Templates', async () => {
        marketplacesApi.getAllTemplatesFromMarketplaces.mockResolvedValue({ data: [shipped] })
        showPreview([address])
        await screen.findByText('Working example')
        fireEvent.click(screen.getByRole('button', { name: 'Back' }))
        expect(JSON.parse(screen.getByTestId('destination').textContent).path).toBe('/marketplaces')
    })

    it('router state needs no list request and failed model access still copies the full flow', async () => {
        credentialsApi.getAllCredentials.mockRejectedValue(new Error('unavailable'))
        showPreview([{ pathname: new URL(address, 'https://example.test').pathname, state: { ...shipped, name: shipped.templateName } }])
        expect(screen.getByText('Working example')).toBeTruthy()
        expect(marketplacesApi.getAllTemplatesFromMarketplaces).not.toHaveBeenCalled()
        expect(marketplacesApi.getAllCustomTemplates).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', { name: 'Use Template' }))
        expect(JSON.parse(JSON.parse((await screen.findByTestId('destination')).textContent).flow)).toEqual(flow)
    })

    it('keeps the preview read only without create permission', async () => {
        mockPermissions = ['templates:marketplace']
        marketplacesApi.getAllTemplatesFromMarketplaces.mockResolvedValue({ data: [shipped] })
        showPreview([address])
        await screen.findByText('Working example')
        expect(screen.queryByRole('button', { name: 'Use Template' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
    })
})

it.each(['Chatflow', 'AgentflowV2'])('%s Use Template adapts the unsaved copy and announces the selected model', async (type) => {
    const flow =
        type === 'Chatflow'
            ? { nodes: [{ id: 'chatOpenAI_0', data: { name: 'chatOpenAI', inputs: {} } }], edges: [] }
            : {
                  nodes: [
                      {
                          id: 'llm_0',
                          data: { name: 'llmAgentflow', inputs: { llmModel: 'chatOpenAI', llmModelConfig: { llmModel: 'chatOpenAI' } } }
                      }
                  ],
                  edges: []
              }
    const models = [
        { name: 'chatOpenAI', label: 'OpenAI', category: 'Chat Models', credential: { credentialNames: ['openAIApi'] } },
        {
            name: 'chatXAI',
            label: 'xAI',
            category: 'Chat Models',
            credential: { credentialNames: ['xaiApi'] },
            inputs: [{ name: 'modelName', type: 'string' }]
        }
    ]
    credentialsApi.getAllCredentials.mockResolvedValue({ data: [{ id: 'xai-key', credentialName: 'xaiApi' }] })
    nodesApi.getNodesByCategory.mockResolvedValue({ data: models })
    const template = { id: 'id', type, name: 'Model example', flowData: JSON.stringify(flow) }
    showPreview([{ pathname: type === 'AgentflowV2' ? '/v2/marketplace/id' : '/marketplace/id', state: template }])
    fireEvent.click(screen.getByRole('button', { name: 'Use Template' }))
    const copy = JSON.parse(JSON.parse((await screen.findByTestId('destination')).textContent).flow)
    expect(JSON.stringify(copy)).toContain('grok-4.7')
    expect(JSON.stringify(copy)).toContain('xai-key')
    expect(JSON.stringify(copy)).not.toContain('chatOpenAI')
    expect(JSON.parse(template.flowData)).toEqual(flow)
    expect(mockDispatch).toHaveBeenCalledWith(
        enqueueSnackbar({
            message: expect.stringContaining('xAI'),
            options: { key: expect.any(Number), variant: 'info' }
        })
    )
})

function CurrentAddress() {
    const location = useLocation()
    return <output data-testid='current-address'>{location.pathname + location.search}</output>
}

function showMarketplace(address) {
    return render(
        <MemoryRouter initialEntries={[address]}>
            <CurrentAddress />
            <Routes>
                <Route path='/marketplaces' element={<Marketplace />} />
                <Route path='/marketplace/:id' element={<MarketplaceCanvas />} />
                <Route path='/v2/marketplace/:id' element={<MarketplaceCanvasV2 />} />
                <Route path='*' element={<Destination />} />
            </Routes>
        </MemoryRouter>
    )
}

describe('starter template entry links', () => {
    const flow = { nodes: [{ id: 'chatOpenAI_0', data: { name: 'chatOpenAI', inputs: {} } }], edges: [] }
    const starter = { id: 'starter', type: 'Chatflow', templateName: 'Conversation Chain', flowData: JSON.stringify(flow) }
    const address = '/marketplaces?use=Chatflow%3AConversation%20Chain'

    it('waits for the templates and creates the full unsaved copy', async () => {
        marketplacesApi.getAllTemplatesFromMarketplaces.mockResolvedValue({ data: [starter] })
        showMarketplace(address)
        const copied = JSON.parse((await screen.findByTestId('destination')).textContent)
        expect(copied.path).toBe('/canvas')
        expect(JSON.parse(copied.flow)).toEqual(flow)
        expect(credentialsApi.getAllCredentials).toHaveBeenCalledTimes(1)
    })

    it('uses a supported credential on the landing-page copy', async () => {
        marketplacesApi.getAllTemplatesFromMarketplaces.mockResolvedValue({ data: [starter] })
        credentialsApi.getAllCredentials.mockResolvedValue({ data: [{ id: 'xai', credentialName: 'xaiApi' }] })
        nodesApi.getNodesByCategory.mockResolvedValue({
            data: [
                { name: 'chatOpenAI', label: 'OpenAI', category: 'Chat Models', credential: { credentialNames: ['openAIApi'] } },
                { name: 'chatXAI', label: 'xAI', category: 'Chat Models', credential: { credentialNames: ['xaiApi'] } }
            ]
        })
        showMarketplace(address)
        const copied = JSON.parse(JSON.parse((await screen.findByTestId('destination')).textContent).flow)
        expect(copied.nodes[0].data.name).toBe('chatXAI')
        expect(copied.nodes[0].data.inputs.FLOWISE_CREDENTIAL_ID).toBe('xai')
        expect(JSON.parse(starter.flowData)).toEqual(flow)
    })

    it('opens a read-only preview without create permission', async () => {
        mockPermissions = ['templates:marketplace']
        marketplacesApi.getAllTemplatesFromMarketplaces.mockResolvedValue({ data: [starter] })
        showMarketplace(address)
        await waitFor(() => expect(screen.getByTestId('current-address').textContent).toContain('/marketplace/starter?'))
        expect(await screen.findByText('Conversation Chain')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Use Template' })).toBeNull()
        expect(credentialsApi.getAllCredentials).not.toHaveBeenCalled()
    })

    it('drops an unavailable example and filters to its type', async () => {
        showMarketplace(address)
        await waitFor(() => expect(screen.getByTestId('current-address').textContent).toBe('/marketplaces?type=Chatflow'))
        expect(screen.getByLabelText('Type').textContent).toContain('Chatflow')
        expect(screen.queryByTestId('destination')).toBeNull()
    })

    it('drops an unknown use value and keeps the requested type', async () => {
        showMarketplace('/marketplaces?use=unknown&type=ETL')
        await waitFor(() => expect(screen.getByTestId('current-address').textContent).toBe('/marketplaces?type=ETL'))
        expect(screen.getByLabelText('Type').textContent).toContain('ETL')
    })

    it('reads a type filter and template cards include a stable address', async () => {
        marketplacesApi.getAllTemplatesFromMarketplaces.mockResolvedValue({ data: [starter] })
        showMarketplace('/marketplaces?type=Chatflow')
        expect(screen.getByLabelText('Type').textContent).toContain('Chatflow')
        fireEvent.click(await screen.findByRole('button', { name: 'Conversation Chain' }))
        await waitFor(() => expect(screen.getByTestId('current-address').textContent).toBe(templateAddress(starter)))
    })
})
