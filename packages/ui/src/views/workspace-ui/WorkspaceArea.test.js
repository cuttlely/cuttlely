/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import harnesses from '@/api/harnesses'
import WorkspaceArea from './WorkspaceArea'

let mockCanCreate = true
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: { listHarnesses: jest.fn() } }))
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/serverSettings', () => ({ __esModule: true, default: {} }))
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: () => ({}) }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: (key) => key !== 'chatflows:create' || mockCanCreate }) }))
jest.mock('react-redux', () => ({ useSelector: (select) => select({ auth: { user: { activeWorkspaceId: 'w1' } } }) }))
jest.mock('./preference', () => ({ useWorkspaceUi: () => ({ enabled: true }), WorkspaceUiPreference: () => null }))
jest.mock('./WorkspaceNavigation', () => ({
    AreaHeading: () => null,
    useWorkspaceNavigation: () => ({
        areas: ['grasp', 'chromata'].map((slug) => ({ slug, path: `/workspace/${slug}`, title: slug, tools: [] })),
        allowed: () => true
    })
}))
jest.mock('./WorkspaceHome', () => {
    const PropTypes = require('prop-types')
    const WorkspacePanel = ({ children }) => <section>{children}</section>
    WorkspacePanel.propTypes = { children: PropTypes.node }
    return { WorkspacePanel }
})
jest.mock('./WorkspaceRun', () => () => null)
jest.mock('./WorkspaceTools', () => ({ __esModule: true, default: () => null, ToolGrid: () => null }))

function show(area, teams = []) {
    harnesses.listHarnesses.mockResolvedValue({ data: teams })
    return render(
        <MemoryRouter initialEntries={[`/workspace/${area}`]}>
            <Routes>
                <Route path='/workspace/:area' element={<WorkspaceArea />} />
            </Routes>
        </MemoryRouter>
    )
}

beforeEach(() => {
    mockCanCreate = true
})

describe.each(['grasp', 'chromata'])('%s teams', (area) => {
    it('an empty workspace offers to create an agent team', async () => {
        show(area)
        expect(await screen.findByText('No agent teams yet')).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Create an agent team' }).getAttribute('href')).toBe('/harnesscanvas')
        expect(screen.getByRole('link', { name: 'See all agent teams' }).getAttribute('href')).toBe('/harnesses')
        expect(screen.getByRole('status').textContent).toContain(
            area === 'grasp'
                ? 'Analyst results appear here after an agent team answers a data question.'
                : 'Runs appear here after an agent team handles a request.'
        )
    })

    it('an unfinished team offers to finish it', async () => {
        show(area, [
            { name: 'care', chatflowId: 'c1', incomplete: true },
            { name: 'orders', chatflowId: 'c/2', incomplete: true },
            { name: 'old', orphaned: true }
        ])
        expect(await screen.findByText('No agent team is ready to run yet')).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Finish care' }).getAttribute('href')).toBe('/harnesscanvas/c1')
        expect(screen.getByRole('link', { name: 'Finish orders' }).getAttribute('href')).toBe('/harnesscanvas/c%2F2')
        expect(screen.getByRole('status').textContent).toContain('2 teams still need setup. Open one, finish it, then save and publish.')
        expect(screen.queryByRole('link', { name: 'Finish old' })).toBeNull()
        expect(screen.getByRole('link', { name: 'See all agent teams' }).getAttribute('href')).toBe('/harnesses')
    })

    it('hides Create without chatflows:create', async () => {
        mockCanCreate = false
        show(area)
        await screen.findByText('No agent teams yet')
        expect(screen.queryByRole('link', { name: 'Create an agent team' })).toBeNull()
        expect(screen.getByRole('link', { name: 'See all agent teams' })).toBeTruthy()
    })

    it('keeps runnable teams and search available', async () => {
        show(area, Array.from({ length: 7 }, (_, i) => ({ name: `team ${i}` })).concat({ name: 'unfinished', incomplete: true }))
        expect(await screen.findByRole('link', { name: 'team 0' })).toBeTruthy()
        expect(screen.queryByText('No agent teams yet')).toBeNull()
        expect(screen.queryByRole('link', { name: 'unfinished' })).toBeNull()
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing' } })
        expect(screen.getByRole('status').textContent).toBe('No teams match this search.')
    })
})
