/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, screen } from '@testing-library/react'
import NavGroup from './NavGroup'
import dashboard from '@/menu-items/dashboard'
import { isGroupActive, isItemActive, menuConfigAllowed, menuItemAllowed } from './activeRoute'

let mockPermissions = []
let mockConfig = {}
let mockDisplay = true
jest.mock('react-redux', () => ({ useSelector: (select) => select({ auth: { permissions: mockPermissions, isGlobal: false } }) }))
jest.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({
        hasDisplay: () => mockDisplay,
        hasPermission: (keys) => keys.split(',').some((key) => mockPermissions.includes(key))
    })
}))
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: () => ({ config: mockConfig }) }))
jest.mock('./NavItem', () => {
    const PropTypes = require('prop-types')
    function NavItem({ item }) {
        return <li>{item.title}</li>
    }
    NavItem.propTypes = { item: PropTypes.object }
    return NavItem
})
jest.mock('./NavCollapse', () => () => null)
jest.mock('./AdminSection', () => () => null)

const items = (group) => (group.children || []).flatMap((child) => (child.children ? items(child) : [child]))
const allItems = items(dashboard).filter((item) => item.type === 'item' && item.url)
const activeOn = (pathname) => allItems.filter((item) => isItemActive(item, pathname)).map((item) => item.id)
const groups = (group) => (group.children || []).flatMap((child) => (child.children ? [child, ...groups(child)] : []))
const admin = groups(dashboard).find((group) => group.type === 'collapse')

describe('Sidebar group headings', () => {
    beforeEach(() => {
        mockPermissions = ['tools:view']
        mockConfig = {}
        mockDisplay = true
    })

    it.each(['permissions', 'config', 'display'])('omits Build when all its items are hidden by %s', (reason) => {
        if (reason !== 'permissions') mockPermissions.push('chatflows:view')
        if (reason === 'display') mockDisplay = false
        const primary = dashboard.children.find((group) => group.id === 'primary')
        const chatflows = primary.children.find((item) => item.id === 'chatflows')
        const item = {
            ...dashboard,
            children: dashboard.children.map((group) =>
                group.id === 'primary'
                    ? {
                          ...group,
                          children: [
                              { ...chatflows, ...(reason === 'config' ? { configFlag: 'DASH_FLOWS' } : {}), display: reason === 'display' }
                          ]
                      }
                    : group
            )
        }
        render(<NavGroup item={item} />)
        expect(screen.queryByText('Build')).toBeNull()
        expect(screen.getByText('Connect & secure')).toBeTruthy()
        expect(screen.getByText('Tools')).toBeTruthy()
    })

    it('shows Build when at least one item is visible', () => {
        mockPermissions = ['chatflows:view']
        render(<NavGroup item={dashboard} />)
        expect(screen.getByText('Build')).toBeTruthy()
        expect(screen.getByText('Chatflows')).toBeTruthy()
        expect(screen.queryByText('Connect & secure')).toBeNull()
    })
})

describe('Sidebar active item', () => {
    it('groups the sidebar into four sections, then Admin', () => {
        expect(dashboard.children.map(({ id, title }) => [id, title])).toEqual([
            ['primary', 'Build'],
            ['data', 'Data & dashboards'],
            ['quality', 'Test & monitor'],
            ['connections', 'Connect & secure'],
            ['management', 'Admin']
        ])
        const ids = dashboard.children.slice(0, 4).flatMap((group) => group.children.map((item) => item.id))
        expect(ids).toEqual([
            'harnesses',
            'agentflows',
            'chatflows',
            'assistants',
            'marketplaces',
            'dashflows',
            'dashflows-sql',
            'etl',
            'document-stores',
            'executions',
            'datasets',
            'evaluators',
            'evaluations',
            'usage',
            'tools',
            'credentials',
            'variables',
            'apikey'
        ])
        expect(new Set(ids).size).toBe(18)
    })

    it('explains look-alike items with a caption', () => {
        const captions = Object.fromEntries(allItems.filter((item) => item.caption).map(({ id, caption }) => [id, caption]))
        expect(captions).toEqual({
            harnesses: 'A lead agent with specialists that your app calls by name',
            agentflows: 'Step-by-step workflows on a visual canvas',
            chatflows: 'A single chat assistant or simple AI app',
            assistants: 'Ready-made assistants with their own instructions',
            'dashflows-sql': 'Saved read-only SQL queries that feed Dashflows cards',
            'document-stores': 'Files and pages your agents can search',
            datasets: 'Test questions and expected answers for evaluations',
            marketplaces: 'Working examples you can copy and change'
        })
        expect(new Set(Object.values(captions)).size).toBe(8)
    })

    it('every grouped item still carries a permission', () => {
        for (const item of allItems) expect(item.permission).toEqual(expect.any(String))
    })

    it('marks only Server Settings on the Server settings page, whatever was clicked before', () => {
        expect(activeOn('/server-settings')).toEqual(['serverSettings'])
        expect(isGroupActive(admin, '/server-settings')).toBe(true)
    })

    it('lists Users and Teams first under Admin', () => {
        expect(admin.children.map((item) => item.id)).toEqual([
            'users',
            'workspaces',
            'roles',
            'authenticationSettings',
            'serverMetrics',
            'serverSettings',
            'serverLogs',
            'auditLog',
            'versionHistory'
        ])
    })

    it('marks Users and Teams by address, including a team members page', () => {
        expect(activeOn('/users')).toEqual(['users'])
        expect(activeOn('/workspaces')).toEqual(['workspaces'])
        expect(activeOn('/workspace-users/team-1')).toEqual(['workspaces'])
        expect(activeOn('/roles')).toEqual(['roles'])
        expect(isGroupActive(admin, '/users')).toBe(true)
        expect(isGroupActive(admin, '/workspace-users/team-1')).toBe(true)
    })

    it('marks Version History on its page even though its id is not its address', () => {
        expect(activeOn('/version-history')).toEqual(['versionHistory'])
    })

    it('marks exactly one item on every page that has one, including the pages under it', () => {
        expect(activeOn('/agentflows')).toEqual(['agentflows'])
        expect(activeOn('/chatflows')).toEqual(['chatflows'])
        expect(activeOn('/document-stores/vector/store-1/doc-2')).toEqual(['document-stores'])
        expect(activeOn('/datasets')).toEqual(['datasets'])
        expect(activeOn('/dataset_rows/ds-1')).toEqual(['datasets'])
        expect(activeOn('/evaluators')).toEqual(['evaluators'])
        expect(activeOn('/evaluations')).toEqual(['evaluations'])
        expect(activeOn('/evaluation_results/ev-1')).toEqual(['evaluations'])
        expect(activeOn('/assistants/custom/abc')).toEqual(['assistants'])
        expect(activeOn('/harnesses/support-team')).toEqual(['harnesses'])
        expect(activeOn('/workspace-users/team-1')).toEqual(['workspaces'])
        expect(activeOn('/users')).toEqual(['users'])
        expect(activeOn('/usage')).toEqual(['usage'])
        expect(activeOn('/server-metrics')).toEqual(['serverMetrics'])
        expect(isGroupActive(admin, '/server-metrics')).toBe(true)
        expect(activeOn('/logs')).toEqual(['serverLogs'])
        expect(activeOn('/audit')).toEqual(['auditLog'])
        expect(isGroupActive(admin, '/logs')).toBe(true)
        expect(isGroupActive(admin, '/agentflows')).toBe(false)
    })

    it('does not match an address that only starts with the same letters', () => {
        expect(isItemActive({ url: '/tools' }, '/toolsets')).toBe(false)
        expect(isItemActive({ url: '/users' }, '/users-old')).toBe(false)
    })

    it('hides Datasets, Evaluators, and Evaluations when the role lacks those view permissions', () => {
        const shown = (permissions) => allItems.filter((item) => menuItemAllowed(item, permissions, false)).map((item) => item.id)
        expect(shown(['chatflows:view'])).not.toEqual(expect.arrayContaining(['datasets', 'evaluators', 'evaluations']))
        expect(shown(['datasets:view'])).toContain('datasets')
        expect(shown(['datasets:view'])).not.toContain('evaluators')
        expect(shown(['datasets:view'])).not.toContain('evaluations')
        expect(shown([])).not.toEqual(expect.arrayContaining(['datasets', 'evaluators', 'evaluations']))
        expect(menuItemAllowed({ permission: 'datasets:view' }, [], true)).toBe(true)
    })

    it('hides Usage unless the role can view chatflows or agentflows', () => {
        const shown = (permissions) => allItems.filter((item) => menuItemAllowed(item, permissions, false)).map((item) => item.id)
        expect(shown(['tools:view'])).not.toContain('usage')
        expect(shown([])).not.toContain('usage')
        expect(shown(['chatflows:view'])).toContain('usage')
        expect(shown(['agentflows:view'])).toContain('usage')
        expect(menuItemAllowed({ permission: 'chatflows:view,agentflows:view' }, [], true)).toBe(true)
    })

    it('marks nothing on a page with no sidebar item, and never matches the root address', () => {
        expect(activeOn('/promote/1')).toEqual([])
        expect(isItemActive({ url: '/' }, '/agentflows')).toBe(false)
        expect(isItemActive({ url: '' }, '/agentflows')).toBe(false)
    })

    it('shows the Dashflows item only when its public setting is on', () => {
        const item = allItems.find((entry) => entry.id === 'dashflows')
        expect(item.configFlag).toBe('DASH_FLOWS')
        expect(item.isBeta).toBeFalsy()
        expect(menuConfigAllowed(item, {})).toBe(false)
        expect(menuConfigAllowed(item, { DASH_FLOWS: false })).toBe(false)
        expect(menuConfigAllowed(item, { DASH_FLOWS: true })).toBe(true)
    })
})
