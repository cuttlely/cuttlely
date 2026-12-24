// A private snapshot holds only grouped values. Live cards bind to a real
// tested source hash. Never invent a published dataset or a refresh schedule.
export function postgresUrl(values) {
    const { host, port, database, username, password } = values
    if (!/^[a-z0-9][a-z0-9.-]*$/i.test(host.trim()) || !/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535)
        throw Error('Enter a hostname without a protocol and a port between 1 and 65535.')
    if (!database.trim() || !username.trim() || !password || ['.', '..'].includes(database.trim()))
        throw Error('Enter the database name, read-only user and password.')
    return (
        'postgresql://' +
        encodeURIComponent(username.trim()) +
        ':' +
        encodeURIComponent(password) +
        '@' +
        host.trim() +
        ':' +
        port +
        '/' +
        encodeURIComponent(database.trim()) +
        '?sslmode=verify-full'
    )
}

export const human = (name) => name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
export function suggestedGroup(fields) {
    const safe = fields.filter(
        (f) => f.role === 'category' && /^(region|category|segment|status|product_type|country|stage)$/i.test(f.name)
    )
    return safe.find((f) => /^region$/i.test(f.name))?.name || safe[0]?.name || fields.find((f) => f.role === 'date')?.name || ''
}
export function guideTitle(relation, measure, group) {
    return (
        (measure ? 'Total ' + human(measure) : human(relation.split('.').pop()) + ' records') + (group ? ' by ' + human(group) : '')
    ).slice(0, 110)
}
export function snapshotData(title, rows, group) {
    return {
        title,
        columns: [...(group ? [{ name: 'category', type: 'text' }] : []), { name: 'result_value', type: 'numeric' }],
        rows: rows.map((r) => (group ? [r.category, r.result_value] : [r.result_value]))
    }
}
export function databaseDraft({ title, relation, measure, group, kind }, source, harness) {
    const metric = measure ? 'Sum of ' + human(measure) : 'Record count'
    const scope = (harness ? 'Published query' : 'PostgreSQL snapshot') + ' · ' + relation + ' · ' + metric + (group ? ' by ' + group : '')
    const card = (id, kind, title, x, y, extra) => ({
        id,
        kind,
        title: title.slice(0, 120),
        source: source.key,
        hash: source.hash,
        scope,
        params: {},
        x,
        y,
        ...extra
    })
    const cards = [
        card(
            'summary',
            'metric',
            metric,
            0,
            0,
            group
                ? { valueField: 'overall', aggregateSql: 'SELECT SUM(result_value) AS overall FROM source' }
                : { valueField: 'result_value' }
        )
    ]
    if (group) cards.push(card('breakdown', kind, title, 400, 0, { labelField: 'category', valueField: 'result_value' }))
    cards.push(card('evidence', 'table', group ? 'Summary by ' + human(group) : 'Source total', 0, 380, {}))
    return {
        title,
        harness: harness || source.key,
        visibility: 'personal',
        intervalSeconds: 0,
        theme: 'cuttlely',
        ...(harness ? { layout: 'canvas' } : {}),
        cards
    }
}
