// A restricted publication consists only of scalar rows whose scope can be established before delivery.
export function validAudience(policy) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return false
    const { field, readers } = policy
    if (
        Object.keys(policy).some((k) => !['field', 'readers'].includes(k)) ||
        !Array.isArray(readers) ||
        readers.some((r) => !r || Object.keys(r).some((k) => !['userId', 'values'].includes(k)))
    )
        return false
    if (field === undefined && Array.isArray(readers) && readers.length && readers.length <= 500)
        return (
            readers.every(
                (r) => r && typeof r.userId === 'string' && r.userId.trim() && r.userId.length <= 160 && r.values === undefined
            ) && new Set(readers.map((r) => r.userId)).size === readers.length
        )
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
    if (field === undefined) return validAudience(definition.audience)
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
                !card.comparison &&
                (card.kind !== 'table' || card.columns?.length > 0) &&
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

function visibleUnits(source, columns) {
    if (!source?.units) return {}
    const units = Object.fromEntries(
        Object.entries(source.units).filter(
            ([field, unit]) => columns.includes(field) && ['count', 'currency', 'percent', 'number'].includes(unit)
        )
    )
    return Object.keys(units).length ? { units } : {}
}

export function baseCardScope(card) {
    return `Saved query · ${card.title || 'Saved query'}`.slice(0, 500)
}
export function cardDeclaresParams(card, snapshotCard) {
    const hasParams = (ref) => !!ref && (Object.keys(ref.params || {}).length > 0 || hasParams(ref.lookup))
    return !snapshotCard || hasParams(card) || hasParams(snapshotCard.source)
}
export function projectAudienceScope(card, snapshotCard) {
    return cardDeclaresParams(card, snapshotCard) ? baseCardScope(card) : card.scope
}
export function effectiveCardScope(card, effective) {
    return [baseCardScope(card), ...effective.map((e) => `${e.label}: ${e.display}`)].join(' · ').slice(0, 500)
}
const requireScope = (scope) => {
    if (typeof scope !== 'string') throw new TypeError('A reader-safe scope is required.')
}
export function readerSafeCard(card, scope) {
    requireScope(scope)
    return { ...card, scope, params: {}, ...(card.lookup ? { lookup: { ...card.lookup, params: {} } } : {}) }
}
export function readerSafeSource(source, scope) {
    requireScope(scope)
    const { effectiveConnectionFingerprint: _connection, ...rest } = source || {}
    return { ...rest, scope, params: {}, ...(source?.lookup ? { lookup: readerSafeSource(source.lookup, scope) } : {}) }
}
export function readerSafeSnapshotCard(card, scope) {
    requireScope(scope)
    return { ...card, source: readerSafeSource(card.source, scope) }
}
export function redactInteractiveReaderPayload({ layout, snapshot }, stored = { layout, snapshot }) {
    const { filters: _filters, interactive: _interactive, ...rest } = layout
    const scopes = new Map(
        stored.layout.cards.map((card) => [
            card.id,
            projectAudienceScope(
                card,
                stored.snapshot.cards.find((c) => c.cardId === card.id)
            )
        ])
    )
    return {
        layout: { ...rest, cards: layout.cards.map((card) => readerSafeCard(card, scopes.get(card.id))) },
        snapshot: {
            ...snapshot,
            cards: snapshot.cards.map((card) => readerSafeSnapshotCard(card, scopes.get(card.cardId))),
            ...(snapshot.pipelineViews
                ? {
                      pipelineViews: {
                          ...snapshot.pipelineViews,
                          views: Object.fromEntries(
                              Object.entries(snapshot.pipelineViews.views).map(([key, view]) => [
                                  key,
                                  { ...view, cards: view.cards.map((card) => readerSafeSnapshotCard(card, card.source.scope)) }
                              ])
                          )
                      }
                  }
                : {})
        }
    }
}

export function readerCardRows(card, data, audienceField, allowedValues) {
    if (
        data.rows.some(
            (row) =>
                !Object.hasOwn(row, audienceField) ||
                typeof row[audienceField] !== 'string' ||
                Object.values(row).some((v) => v != null && !['number', 'string', 'boolean'].includes(typeof v))
        )
    )
        return null
    const allowed = new Set(allowedValues)
    const columns = [card.valueField, card.labelField, card.seriesField, card.filterField, ...(card.columns || [])].filter(Boolean)
    const rows = data.rows
        .filter((row) => allowed.has(row[audienceField]))
        .map((row) => Object.fromEntries(columns.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]])))
    const source = {
        pin: data.source.pin,
        ...visibleUnits(data.source, columns),
        harness: data.source.harness,
        hash: data.source.hash,
        version: data.source.version,
        scope: card.scope,
        observation: data.source.observation,
        params: {}
    }
    return { cardId: card.id, rows, source, fetchedAt: data.fetchedAt }
}

export function readerPublication(publication, userId) {
    const { definition, snapshot } = publication
    if (!definition.audience) return publication
    const reader = definition.audience.readers.find((r) => r.userId === userId)
    if (!reader || !scopeReady(definition, snapshot)) return null
    const { audience, ...layout } = definition
    const withoutDrilldown = ({ drilldown: _drilldown, ...card }) => card
    if (audience.field === undefined) {
        if (!definition.interactive)
            return { ...publication, publicToken: null, definition: { ...layout, cards: layout.cards.map(withoutDrilldown) } }
        const safe = redactInteractiveReaderPayload({ layout: { ...layout, cards: layout.cards.map(withoutDrilldown) }, snapshot })
        return { ...publication, publicToken: null, definition: safe.layout, snapshot: safe.snapshot }
    }
    // Project only bound display fields. A sibling row's hidden fields, opaque source packets,
    // filter values, query parameters and the grants of other readers never cross this boundary.
    const cards = definition.cards.map((card) => {
        const data = snapshot.cards.find((c) => c.cardId === card.id)
        return readerCardRows(card, data, audience.field, reader.values)
    })
    const projected = {
        layout: { ...layout, cards: layout.cards.map((card) => ({ ...withoutDrilldown(card), params: {} })) },
        snapshot: { id: snapshot.id, refreshedAt: snapshot.refreshedAt, cards }
    }
    const safe = definition.interactive ? redactInteractiveReaderPayload(projected, { layout, snapshot }) : projected
    return {
        id: publication.id,
        publishedAt: publication.publishedAt,
        publicToken: null,
        definition: safe.layout,
        snapshot: safe.snapshot,
        ...(definition.interactive ? { filterDescriptors: publication.filterDescriptors, publicationId: publication.publicationId } : {})
    }
}

// A public link never serializes the editor definition, source rows or arbitrary
// provider metadata. Table authors must explicitly choose their displayed fields.
export function displayPublication({ definition, snapshot, publishedAt }, { fullTableRows = false } = {}) {
    const pick = (obj, keys) => Object.fromEntries(keys.filter((key) => Object.hasOwn(obj, key)).map((key) => [key, obj[key]]))
    const cards = definition.cards.map((card) =>
        pick(card, [
            'id',
            'title',
            'page',
            'kind',
            'view',
            'sort',
            'width',
            'height',
            'size',
            'x',
            'y',
            'unitHint',
            'valueField',
            'labelField',
            'seriesField',
            'columns',
            'grain',
            'priorityColumns',
            'note',
            'target',
            'comparisonLabel'
        ])
    )
    const data = cards.map((card) => {
        const item = snapshot.cards?.find((d) => d.cardId === card.id)
        const columns =
            card.kind === 'table'
                ? card.columns
                : [
                      card.valueField,
                      ...(card.kind === 'metric' ? [] : [card.labelField]),
                      ...(['stacked', 'pivot'].includes(card.kind) ? [card.seriesField] : [])
                  ].filter(Boolean)
        if (!item) return { cardId: card.id, rows: [], source: {} }
        if (
            !columns?.length ||
            columns.length > 12 ||
            columns.some(
                (key) =>
                    [
                        'account_id',
                        'opportunity_id',
                        'opp_id',
                        'original_record',
                        'deal_details',
                        'inline_rows',
                        'risk_quarter_payload'
                    ].includes(key) || key.endsWith('_markdown')
            )
        )
            throw new Error('Choose visible fields before publishing.')
        const formats = definition.cards.find((c) => c.id === card.id)?.formats
        if (formats) card.formats = pick(formats, columns)
        if (card.priorityColumns) card.priorityColumns = card.priorityColumns.filter((col) => columns.includes(col))
        const sourceRows =
            fullTableRows && card.kind === 'table'
                ? item.rows
                : item.rows.slice(0, card.kind === 'metric' ? 1 : card.kind === 'table' ? 10 : item.rows.length)
        const rows = sourceRows.map((row) => {
            const projected = pick(row, columns)
            if (Object.values(projected).some((v) => v != null && !['string', 'number', 'boolean'].includes(typeof v)))
                throw new Error('Choose plain text or numeric columns.')
            return projected
        })
        return { cardId: card.id, rows, source: visibleUnits(item.source, columns), fetchedAt: item.fetchedAt }
    })
    return {
        publishedAt,
        publicMode: 'display',
        definition: {
            ...pick(definition, ['title', 'theme', 'accent', 'layout', 'blocks', 'briefStyle', 'allowPublicCsvExport', 'links']),
            cards
        },
        snapshot: { id: snapshot.id, refreshedAt: snapshot.refreshedAt, cards: data }
    }
}
