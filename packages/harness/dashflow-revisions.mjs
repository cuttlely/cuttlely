import { isDeepStrictEqual } from 'node:util'

// Apply only to validated definitions. New fields invalidate the data by default.
function dataDefinition(definition) {
    const { cards, ...rest } = definition
    for (const key of ['title', 'theme', 'accent', 'blocks', 'layout', 'briefStyle', 'allowPublicCsvExport', 'links', 'filters'])
        delete rest[key]
    const bindings = cards.map((card) => {
        const binding = { ...card }
        for (const key of ['title', 'x', 'y', 'width', 'height', 'size', 'formats', 'unitHint', 'grain', 'priorityColumns', 'drilldown'])
            delete binding[key]
        return binding
    })
    return { ...rest, cards: bindings }
}

export function sameDashboardData(previous, next) {
    return isDeepStrictEqual(dataDefinition(previous), dataDefinition(next))
}

export function sameDashboardBindings(previous, next) {
    const withoutParams = (definition) => ({ ...definition, cards: definition.cards.map(({ params: _params, ...card }) => card) })
    return isDeepStrictEqual(withoutParams(previous), withoutParams(next))
}

// Definition revisions travel with a dashboard during a side-store move.
// History is internal and must never be included in previews, publications or templates.
export function currentDefinition(row) {
    const { _revisions, ...definition } = JSON.parse(row.definition)
    return definition
}

export function revisionHistory(row) {
    return JSON.parse(row.definition)._revisions || []
}

export function saveRevision(row, definition) {
    const previous = { revision: row.revision, definition: currentDefinition(row) }
    const history = [...revisionHistory(row), previous].slice(-20)
    return JSON.stringify({ ...definition, _revisions: history })
}

// The caller holds the same dashboard write lock used to claim a refresh.
export function needsOpenRefresh(row, now = Date.now()) {
    const definition = currentDefinition(row)
    if (!definition.refreshOnOpenSeconds || !definition.cards.length || definition.archived || row.lease_until > now) return false
    const last = row.snapshot && Date.parse(JSON.parse(row.snapshot).refreshedAt)
    return !last || now - last >= definition.refreshOnOpenSeconds * 1000
}
