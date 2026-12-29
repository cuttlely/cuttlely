/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import CanvasStarterChecklist from './CanvasStarterChecklist'

const mockState = { auth: { isAuthenticated: true, user: { id: 'starter-user' } } }
jest.mock('react-redux', () => ({ useSelector: (selector) => selector(mockState) }))

const view = (props = {}) =>
    createElement(
        MemoryRouter,
        null,
        createElement(CanvasStarterChecklist, { kind: 'harness', nodes: [], edges: [], saved: false, ...props })
    )

beforeEach(() => {
    localStorage.clear()
    mockState.auth.user.id = 'starter-user'
})

test('Don’t show again persists', () => {
    const { unmount } = render(view({ children: 'Canvas hint' }))
    expect(screen.getByRole('region', { name: 'Getting started' }).textContent).toContain('Getting started · 0/4')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }))
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.getByText('Canvas hint')).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('cuttlely.canvasStarter.starter-user'))).toEqual({ harness: true })
    unmount()
    render(view())
    expect(screen.queryByRole('region')).toBeNull()
})

test('reset event shows it again', () => {
    const { rerender } = render(view())
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }))
    fireEvent(window, new Event('cuttlely-canvas-starter'))
    expect(screen.queryByRole('region')).toBeNull()
    localStorage.setItem('cuttlely.canvasStarter.starter-user', '{}')
    fireEvent(window, new Event('cuttlely-canvas-starter'))
    expect(screen.getByRole('region', { name: 'Getting started' })).toBeTruthy()
    rerender(view({ saved: true }))
    expect(screen.getByRole('region').textContent).toContain('Getting started · 1/4')
})

test('offers a working example only with the templates permission', () => {
    const { rerender } = render(view({ canUseTemplates: true }))
    expect(screen.getByRole('link', { name: 'Start from a working example' }).getAttribute('href')).toBe('/marketplaces?type=Harness')
    expect(screen.getByText('Open a ready-made agent team you can run and change.')).toBeTruthy()
    rerender(view({ canUseTemplates: false }))
    expect(screen.queryByRole('link')).toBeNull()
    rerender(view({ kind: 'agentflow', canUseTemplates: true }))
    expect(screen.getByRole('link', { name: 'Start from a working example' }).getAttribute('href')).toBe('/marketplaces?type=AgentflowV2')
    expect(screen.getByText('Open a ready-made workflow you can run and change.')).toBeTruthy()
})

test('Add buttons select the requested card and steps follow wiring', () => {
    const onAdd = jest.fn()
    const { rerender } = render(view({ onAdd }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add specialist' }))
    expect(onAdd.mock.calls).toEqual([['harnessChief'], ['harnessSpecialist']])
    rerender(view({ onAdd, nodes: [{ id: 'lead', data: { name: 'harnessChief' } }] }))
    expect(screen.getByRole('region').textContent).toContain('Getting started · 1/4')
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull()
})

test('saved canvases stay hidden and a dismissed guide shows its fallback', () => {
    const { rerender } = render(view({ saved: true, children: 'Canvas hint' }))
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.getByText('Canvas hint')).toBeTruthy()
    rerender(view({ saved: false }))
    expect(screen.queryByRole('region')).toBeNull()
})

test('agentflow steps and dismissal stay separate from harness and user preferences', () => {
    const { rerender } = render(view({ kind: 'agentflow', nodes: [{ id: 'start' }] }))
    expect(screen.getByRole('region').textContent).toContain('Getting started · 1/4')
    expect(screen.getByText('Connect Start to it')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }))
    rerender(view())
    expect(screen.getByRole('region')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }))
    mockState.auth.user.id = 'another-user'
    rerender(view())
    expect(screen.getByRole('region')).toBeTruthy()
})

test('Show starter guide opens the guide on a canvas opened from a saved flow', () => {
    render(view({ saved: true, children: 'Canvas hint' }))
    expect(screen.queryByRole('region')).toBeNull()
    fireEvent(window, new Event('cuttlely-canvas-starter'))
    expect(screen.getByRole('region', { name: 'Getting started' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }))
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.getByText('Canvas hint')).toBeTruthy()
})
