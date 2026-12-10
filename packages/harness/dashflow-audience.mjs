// A restricted publication consists only of scalar rows whose scope can be established before delivery.
export function validAudience(policy) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return false
    const { field, readers } = policy
    if (typeof field !== 'string' || !/^[a-z][a-z0-9_]{0,79}$/i.test(field) || ['constructor', 'prototype'].includes(field)) return false
    if (!Array.isArray(readers) || !readers.length || readers.length > 500) return false
    const ids = new Set()
    return readers.every((entry) => {
        if (!entry || typeof entry.userId !== 'string' || !entry.userId.length || entry.userId.length > 160 || ids.has(entry.userId))
            return false
        ids.add(entry.userId)
        return (
            Array.isArray(entry.values) &&
            entry.values.length > 0 &&
            entry.values.length <= 100 &&
            entry.values.every((v) => typeof v === 'string' && v.trim() && v.length <= 160)
        )
    })
}
export function scopeReady(definition, snapshot) {
    const field = definition.audience?.field
    return (
        validAudience(definition.audience) &&
        !snapshot.pipelineViews &&
        definition.cards.length > 0 &&
        definition.cards.every((card) => {
            const data = snapshot.cards.find((c) => c.cardId === card.id)
            return (
                !card.lookup &&
                !card.rowsPath &&
                !card.completePath &&
                !card.selectionCountPath &&
                !card.aggregateSql &&
                data &&
                !data.evidenceRows &&
                data.rows.every(
                    (row) =>
                        Object.hasOwn(row, field) &&
                        typeof row[field] === 'string' &&
                        Object.values(row).every((v) => v == null || ['number', 'string', 'boolean'].includes(typeof v))
                )
            )
        })
    )
}

export function readerPublication(publication, userId) {
    const { definition, snapshot } = publication
    if (!definition.audience) return publication
    const reader = definition.audience.readers.find((r) => r.userId === userId)
    if (!reader || !scopeReady(definition, snapshot)) return null
    const { audience, ...layout } = definition
    const allowed = new Set(reader.values)
    // Project only bound display fields. A sibling row's hidden fields, opaque source packets,
    // filter values, query parameters and the grants of other readers never cross this boundary.
    const cards = definition.cards.map((card) => {
        const data = snapshot.cards.find((c) => c.cardId === card.id)
        const columns = [card.valueField, card.labelField, card.seriesField, card.filterField, ...(card.columns || [])].filter(Boolean)
        const rows = data.rows
            .filter((row) => allowed.has(row[audience.field]))
            .map((row) => Object.fromEntries(columns.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]])))
        const source = {
            pin: data.source.pin,
            harness: data.source.harness,
            hash: data.source.hash,
            version: data.source.version,
            scope: card.scope,
            observation: data.source.observation,
            params: {}
        }
        return { cardId: card.id, rows, source, fetchedAt: data.fetchedAt }
    })
    return {
        id: publication.id,
        publishedAt: publication.publishedAt,
        publicToken: null,
        definition: { ...layout, cards: layout.cards.map((card) => ({ ...card, params: {} })) },
        snapshot: { id: snapshot.id, refreshedAt: snapshot.refreshedAt, cards }
    }
}
