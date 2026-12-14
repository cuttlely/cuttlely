// Group only the tools already filtered by the current workspace, role and feature flags.
const sections = {
    studio: [
        ['Build applications', ['harnesses', 'chatflows', 'agentflows']],
        ['Data and integrations', ['etl', 'tools', 'variables']],
        ['Resources', ['marketplaces', 'assistants', 'versionHistory']]
    ],
    anchor: [
        ['Evaluate quality', ['evaluations', 'datasets', 'evaluators']],
        ['Evidence and knowledge', ['evidence', 'document-stores']]
    ],
    settings: [
        ['People and access', ['users', 'workspaces', 'roles']],
        ['Connections and security', ['credentials', 'apikey', 'authenticationSettings']]
    ],
    grasp: [['Dashboards and data', ['dashflows', 'dashflows-sql']]],
    chromata: [['Execution history', ['executions']]],
    sqwd: [
        ['Monitor', ['serverMetrics', 'usage']],
        ['Investigate', ['serverLogs', 'auditLog']],
        ['Manage', ['serverSettings', 'promote']]
    ]
}
export function groupTools(slug, tools) {
    const remaining = new Map(tools.map((tool) => [tool.id, tool]))
    const groups = (sections[slug] || []).map(([title, ids]) => {
        const items = ids.map((id) => remaining.get(id)).filter(Boolean)
        ids.forEach((id) => remaining.delete(id))
        return { title, items }
    })
    if (remaining.size) groups.push({ title: 'Tools', items: [...remaining.values()] })
    return groups.filter(({ items }) => items.length)
}
