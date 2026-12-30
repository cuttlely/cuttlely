import { platform, towers } from '../../../../../website/src/data/brands.mjs'
import dashboard from '@/menu-items/dashboard'
export { mutedText } from './accent'

const areaTools = {
    studio: ['harnesses', 'chatflows', 'agentflows', 'etl', 'marketplaces', 'versionHistory', 'assistants', 'tools', 'variables'],
    chromata: ['teamRuns', 'executions'],
    anchor: ['evaluations', 'datasets', 'evaluators', 'document-stores', 'evidence'],
    grasp: ['analyst', 'dashflows', 'dashflows-sql'],
    sqwd: ['serverMetrics', 'usage', 'serverSettings', 'serverLogs', 'auditLog', 'promote']
}

const additionalTools = [
    { id: 'teamRuns', title: 'Agent team runs', url: '/workspace/chromata', permission: 'chatflows:view' },
    { id: 'evidence', title: 'Run evidence', url: '/workspace/anchor', permission: 'chatflows:view' },
    { id: 'analyst', title: 'Analyst', url: '/workspace/grasp', permission: 'chatflows:view' },
    { id: 'promote', title: 'Promote', url: '/promote', permission: 'server:owner' },
    { id: 'appearance', title: 'Appearance', url: '/settings/appearance' }
]

const tools = [...dashboard.children.flatMap((group) => group.children), ...additionalTools]
const findTool = (id) => tools.find((tool) => tool.id === id)
const canvasRoutes = [
    '/harnesscanvas',
    '/canvas',
    '/agentcanvas',
    '/v2/agentcanvas',
    '/etlcanvas',
    '/versions',
    '/marketplace',
    '/v2/marketplace'
]
const relatedRoutes = {
    chromata: ['/harnesses/', '/execution/'],
    anchor: ['/dataset_rows', '/evaluation_results'],
    grasp: ['/dashboards']
}

export const home = { ...platform, slug: 'unite', path: '/workspace/home', title: 'Cuttlely' }
export const areaSubtitles = {
    unite: 'Home: recent work and quick starts',
    studio: 'Build agent teams and flows',
    chromata: 'Watch runs and run history',
    anchor: 'Test answers and check evidence',
    grasp: 'Dashboards, data and analyst results',
    sqwd: 'Server health, logs and settings'
}
export const help = [
    { title: 'Docs', url: 'https://cuttlely.com/docs/' },
    { title: 'Tutorials', url: 'https://cuttlely.com/docs/how-to/#video-walkthroughs' }
]
export const areas = towers.map((brand) => ({
    ...brand,
    title: brand.slug === 'sqwd' ? brand.name : brand.name[0] + brand.name.slice(1).toLowerCase(),
    path: `/workspace/${brand.slug}`,
    tools: areaTools[brand.slug].map(findTool)
}))
export const settings = ['appearance', 'credentials', 'apikey', 'users', 'workspaces', 'roles', 'authenticationSettings'].map(findTool)

export const creation = [
    { title: 'Agent team', url: '/harnesscanvas', permission: 'chatflows:create' },
    { title: 'Chatflow', url: '/canvas', permission: 'chatflows:create' },
    { title: 'Agentflow', url: '/v2/agentcanvas', permission: 'agentflows:create' },
    { title: 'ETL pipeline', url: '/etlcanvas', permission: 'chatflows:create' }
]

export function visibleTool(tool, auth, config) {
    return (
        (!tool.permission || auth.hasPermission(tool.permission)) &&
        (!tool.display || auth.hasDisplay(tool.display)) &&
        (!tool.configFlag || config[tool.configFlag] === true || config[tool.configFlag] === 'true')
    )
}

function isRoute(pathname, route) {
    return pathname === route || pathname.startsWith(`${route}/`)
}

export function activeArea(pathname) {
    if (pathname === '/' || isRoute(pathname, home.path)) return home
    if (canvasRoutes.some((route) => isRoute(pathname, route))) return areas[0]
    return (
        areas.find(
            (area) =>
                isRoute(pathname, area.path) ||
                relatedRoutes[area.slug]?.some((route) => (route.endsWith('/') ? pathname.startsWith(route) : isRoute(pathname, route))) ||
                area.tools.some((tool) => isRoute(pathname, tool.url) && tool.id !== 'harnesses')
        ) || (pathname === '/harnesses' ? areas[0] : undefined)
    )
}

export function teamRunPath(name, runId, area = 'chromata') {
    return `/workspace/${area}/${encodeURIComponent(name)}${runId ? `?run=${encodeURIComponent(runId)}` : ''}`
}

export function classicFallback(area, name, runId, allows) {
    if (['chromata', 'anchor', 'grasp'].includes(area) && allows(findTool('harnesses'))) {
        if (name) return `/harnesses/${encodeURIComponent(name)}${runId ? `?run=${encodeURIComponent(runId)}` : ''}`
        if (area === 'chromata') return '/harnesses'
    }
    const fallback = areas.find((item) => item.slug === area)?.tools.find((tool) => !tool.url.startsWith('/workspace/') && allows(tool))
    return fallback?.url || '/'
}
