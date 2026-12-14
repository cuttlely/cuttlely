// The UI labels are for display only. A selection always retains its published node ID and exact relation.
export const connectionName = (connection) => {
    const label = connection.label?.trim()
    if (label && !/^(Postgres \(MCP\)|PostgreSQL MCP)$/i.test(label)) return label
    const name = connection.nodeId.replace(/_pg$/i, '').replace(/[_-]+/g, ' ')
    return name.charAt(0).toUpperCase() + name.slice(1)
}

export function groupTables(connections) {
    const tables = new Map()
    for (const connection of connections) {
        for (const relation of new Set(connection.relations)) {
            if (!tables.has(relation)) tables.set(relation, [])
            tables.get(relation).push(connection)
        }
    }
    return [...tables.keys()].sort().map((relation) => ({ relation, connections: tables.get(relation) }))
}

export function sourceHelp(err, saving = false) {
    const status = err.response?.status
    if (err instanceof SyntaxError) return 'Check the JSON in the optional inputs. Use double quotes around field names and text.'
    if (status === 403)
        return 'This source needs approval. Ask a workspace admin to check the published connection and your SQL author permission.'
    if (status === 401) return 'Your session expired. Copy your work before signing in again.'
    if (status === 429) return 'The request limit was reached. Wait a minute, then try again.'
    if (status === 504 || err.code === 'ECONNABORTED' || err.code === 'ERR_NETWORK')
        return saving
            ? 'Could not confirm the save. Check the dataset versions before trying again.'
            : 'The source took too long to respond. Your work is still here. Retry or choose a different approved table.'
    if (status >= 500) return 'The service could not finish this check. Retry in a moment. Your entries are still here.'
    if (err.response?.data?.message === 'Could not describe the selected table.')
        return 'Could not load columns. Try the table again or ask the owner to check whether the saved connection can read it.'
    return err.response?.data?.message || err.message || 'Could not verify the source. Try another approved table.'
}
