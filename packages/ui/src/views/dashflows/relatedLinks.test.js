/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render } from '@testing-library/react'
jest.mock('@/api/client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
import VisualStudio from './VisualStudio'

jest.mock('reactflow', () => ({
    __esModule: true,
    default: function MockReactFlow() {
        const React = require('react')
        return React.createElement('div', { 'data-testid': 'reactflow-canvas' })
    },
    Background: () => null,
    Controls: () => null
}))

function StubCard() {
    return createElement('div', { 'data-testid': 'stub-card' })
}
StubCard.propTypes = {}

const card = {
    id: 'c1',
    title: 'Metric',
    page: 'Page 1',
    kind: 'metric',
    source: 'test:src',
    valueField: 'amount',
    x: 0,
    y: 0,
    width: 960,
    height: 480
}

function makeRecord(links) {
    return {
        id: 'dash-1',
        definition: { title: 'Executive overview', harness: 'test-harness', intervalSeconds: 0, cards: [card], links },
        snapshot: { refreshedAt: '2026-03-03T00:00:00Z', cards: [{ cardId: 'c1', rows: [{ amount: 100 }], source: {} }] }
    }
}

const baseProps = {
    client: jest.fn(),
    sources: [{ name: 'test-harness', label: 'Test' }],
    Card: StubCard,
    user: 'tester',
    workspaceId: 'ws-1',
    published: true
}

const unsafe = [
    { label: 'Script', url: 'javascript:alert(1)' },
    { label: 'Plain http', url: 'http://example.com/x' },
    { label: 'Protocol relative', url: '//evil.example/x' },
    { label: 'Credentials', url: 'https://user:pass@example.com/x' },
    { label: 'Traversal', url: '/dashboards/../admin' }
]

describe('VisualStudio related dashboard links (Item 8)', () => {
    it('renders safe links in the pill row with noopener for https and drops malformed links', () => {
        const links = [
            { label: 'External report', url: 'https://example.com/exec', description: 'Quarterly' },
            { label: 'Internal detail', url: '/dashboards/abcdef123456' },
            ...unsafe
        ]
        const { container } = render(createElement(VisualStudio, { ...baseProps, initial: makeRecord(links) }))
        const pillRow = container.querySelector('.vs-related-links')
        expect(pillRow).toBeTruthy()
        const anchors = [...pillRow.querySelectorAll('a')]
        expect(anchors.map((a) => a.textContent)).toEqual(['External report', 'Internal detail'])
        expect(anchors[0].getAttribute('href')).toBe('https://example.com/exec')
        expect(anchors[0].getAttribute('target')).toBe('_blank')
        expect(anchors[0].getAttribute('rel')).toBe('noopener noreferrer')
        expect(anchors[1].getAttribute('href')).toBe('/dashboards/abcdef123456')
        expect(anchors[1].getAttribute('target')).toBeNull()
        for (const a of container.querySelectorAll('a')) {
            expect(a.getAttribute('href') || '').not.toMatch(/^(javascript:|http:|\/\/)/i)
            expect(a.getAttribute('href') || '').not.toContain('user:pass')
        }
    })

    it('renders safe links in the dropdown for 4 to 8 links and drops malformed links', () => {
        const links = [
            { label: 'External one', url: 'https://example.com/one' },
            { label: 'External two', url: 'https://example.com/two' },
            { label: 'Internal one', url: '/dashboards/abcdef123456' },
            { label: 'Public one', url: '/public/dashboards/abcdef123456' },
            { label: 'Script', url: 'javascript:alert(1)' }
        ]
        const { container } = render(createElement(VisualStudio, { ...baseProps, initial: makeRecord(links) }))
        expect(container.querySelector('.vs-related-links')).toBeNull()
        const trigger = [...container.querySelectorAll('button')].find((b) => /Related dashboards/.test(b.textContent))
        expect(trigger).toBeTruthy()
        expect(trigger.textContent).toContain('Related dashboards (4)')
        fireEvent.click(trigger)
        const menu = container.querySelector('[role="menu"][aria-label="Related dashboards"]')
        expect(menu).toBeTruthy()
        const anchors = [...menu.querySelectorAll('a')]
        expect(anchors.map((a) => a.textContent.trim())).toEqual(['External one', 'External two', 'Internal one', 'Public one'])
        for (const a of anchors.slice(0, 2)) {
            expect(a.getAttribute('target')).toBe('_blank')
            expect(a.getAttribute('rel')).toBe('noopener noreferrer')
        }
        expect(anchors[2].getAttribute('target')).toBeNull()
        expect(menu.textContent).not.toContain('Script')
    })

    it('renders no related dashboard navigation when every link is malformed', () => {
        const { container } = render(createElement(VisualStudio, { ...baseProps, initial: makeRecord(unsafe) }))
        expect(container.querySelector('.vs-related-links')).toBeNull()
        expect([...container.querySelectorAll('button')].some((b) => /Related dashboards/.test(b.textContent))).toBe(false)
        expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
    })
})
