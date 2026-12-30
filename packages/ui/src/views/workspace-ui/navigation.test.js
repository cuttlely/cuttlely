import { activeArea, areas, areaSubtitles, classicFallback, home, teamRunPath, visibleTool } from './navigation'

const auth = (permissions) => ({
    hasPermission: (permission) => permission.split(',').some((part) => permissions.includes(part)),
    hasDisplay: () => true
})

test('every brand area has a plain-English subtitle', () => {
    expect(areaSubtitles).toEqual({
        unite: 'Home: recent work and quick starts',
        studio: 'Build agent teams and flows',
        chromata: 'Watch runs and run history',
        anchor: 'Test answers and check evidence',
        grasp: 'Dashboards, data and analyst results',
        sqwd: 'Server health, logs and settings'
    })
    expect(Object.keys(areaSubtitles)).toEqual([home, ...areas].map((area) => area.slug))
})

test('the signed-in navigation shares the canonical brand names and actions', () => {
    expect([home, ...areas].map(({ title, action }) => [title, action])).toEqual([
        ['Cuttlely', 'Unite'],
        ['Studio', 'Design'],
        ['Chromata', 'Execute'],
        ['Anchor', 'Verify'],
        ['Grasp', 'Understand'],
        ['SQWD', 'Scale']
    ])
    expect(activeArea('/harnesscanvas/team-id')?.slug).toBe('studio')
    expect(activeArea('/harnesses/customer-care')?.slug).toBe('chromata')
    expect(activeArea('/evaluation_results/eval-id')?.slug).toBe('anchor')
    expect(activeArea('/dashflows-sql')?.slug).toBe('grasp')
    expect(activeArea('/dashboards/view-id')?.slug).toBe('grasp')
    expect(activeArea('/server-settings')?.slug).toBe('sqwd')
    expect(activeArea('/server-metrics')?.slug).toBe('sqwd')
})

test('a bookmarked run keeps its team and selected run when switching to Classic', () => {
    const allows = (tool) => visibleTool(tool, auth(['chatflows:view']), {})
    expect(teamRunPath('customer-care', 'run_id', 'anchor')).toBe('/workspace/anchor/customer-care?run=run_id')
    expect(classicFallback('anchor', 'customer-care', 'run_id', allows)).toBe('/harnesses/customer-care?run=run_id')
    expect(classicFallback('chromata', undefined, undefined, allows)).toBe('/harnesses')
    expect(classicFallback('grasp', undefined, undefined, allows)).toBe('/')
})

test('the grouped routes respect permission and deployment flags', () => {
    const dashboards = areas.find(({ slug }) => slug === 'grasp').tools.find(({ id }) => id === 'dashflows')
    const settings = areas.find(({ slug }) => slug === 'sqwd').tools.find(({ id }) => id === 'serverSettings')
    expect(visibleTool(dashboards, auth(['chatflows:update']), {})).toBe(false)
    expect(visibleTool(dashboards, auth(['chatflows:update']), { DASH_FLOWS: true })).toBe(true)
    expect(visibleTool(dashboards, auth(['chatflows:view']), { DASH_FLOWS: true })).toBe(true)
    expect(visibleTool(dashboards, auth([]), { DASH_FLOWS: true })).toBe(false)
    const sql = areas.find(({ slug }) => slug === 'grasp').tools.find(({ id }) => id === 'dashflows-sql')
    expect(visibleTool(sql, auth(['chatflows:view']), { DASH_FLOWS: true })).toBe(false)
    expect(visibleTool(sql, auth(['dashflows:author-sql']), { DASH_FLOWS: true })).toBe(true)
    expect(visibleTool(settings, auth(['chatflows:view']), {})).toBe(false)
    const metrics = areas.find(({ slug }) => slug === 'sqwd').tools.find(({ id }) => id === 'serverMetrics')
    expect(metrics.title).toBe('Server Metrics')
    expect(visibleTool(metrics, auth(['chatflows:view']), {})).toBe(false)
    expect(visibleTool(metrics, auth(['server:owner']), {})).toBe(true)
})
